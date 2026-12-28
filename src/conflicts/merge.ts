import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { git, gitBytes, type GitOptions } from '../git/git';
import { borrowObjects } from '../review/session';

/** A version of a file in git. */
interface Entry {
  mode: string;
  oid: string;
}

export interface Conflict {
  path: string;
  /** `text` can be merged line by line. For the others, one of both versions has to be chosen. */
  kind: 'text' | 'choice';
  /** Each version, when the file exists there. */
  ancestor?: Entry;
  head?: Entry;
  base?: Entry;
  /** What replaces it. `null` deletes the file. */
  resolution?: Entry | null;
}

interface State {
  clonePath: string;
  headSha: string;
  baseSha: string;
  baseBranch: string;
  headBranch: string;
  /** The merge as far as git could do it. */
  tree: string;
  conflicts: Conflict[];
}

export interface MergeRequest {
  clonePath: string;
  headSha: string;
  baseBranch: string;
  headBranch: string;
  fetchUrl: string;
  fetchEnv?: Record<string, string>;
  signal?: AbortSignal;
}

/** Something the user can act on. */
export class MergeError extends Error {}

const folderName = 'merge';
/** The conflicts that come down to a choice for each file. */
const choices = new Set(['CONFLICT (contents)', 'CONFLICT (binary)', 'CONFLICT (modify/delete)', 'CONFLICT (rename/delete)']);
const regular = /^100(?:644|755)$/;
const largestText = 5 * 1024 * 1024;

/**
 * Merges the base branch into a pull request inside a repository of its own, without a working copy. Nothing leaves
 * this computer until `push`.
 */
export class Merge {
  private constructor(private readonly folder: string, private readonly state: State) {}

  get conflicts(): readonly Conflict[] {
    return this.state.conflicts;
  }

  get headSha(): string {
    return this.state.headSha;
  }

  get baseBranch(): string {
    return this.state.baseBranch;
  }

  get headBranch(): string {
    return this.state.headBranch;
  }

  get left(): number {
    return this.conflicts.filter(({ resolution }) => resolution === undefined).length;
  }

  /** The one that was left unfinished in a review, when it still belongs to the same commit. */
  static async resume(root: string, headSha: string): Promise<Merge | undefined> {
    const folder = join(root, folderName);
    try {
      const state = JSON.parse(await readFile(join(folder, 'state.json'), 'utf8')) as State;
      return state.headSha === headSha ? new Merge(folder, state) : undefined;
    } catch {
      return undefined;
    }
  }

  static async discard(root: string): Promise<void> {
    await rm(join(root, folderName), { recursive: true, force: true, maxRetries: 5 });
  }

  static async start(root: string, request: MergeRequest): Promise<Merge> {
    const { clonePath, headSha, baseBranch, headBranch, fetchUrl, fetchEnv, signal } = request;
    await Merge.discard(root);
    const folder = join(root, folderName);
    const repository = join(folder, 'repo.git');
    await mkdir(join(folder, 'no-hooks'), { recursive: true });
    try {
      await git(['init', '--quiet', '--bare', '--template=', repository], { cwd: folder });
      await borrowObjects(clonePath, repository, signal);
      const run = runner(folder, signal);
      // The whole history, because git needs the commit where both branches parted.
      await run(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--end-of-options',
        fetchUrl, `+${headSha}:refs/merge/head`, `+refs/heads/${baseBranch}:refs/merge/base`], { env: fetchEnv });
      const baseSha = (await run(['rev-parse', 'refs/merge/base'])).trim();
      const output = await run(['merge-tree', '--write-tree', '-z', '--messages', headSha, baseSha], { accepted: [1] }).catch((error: unknown) => {
        if (/usage: git merge-tree|unknown option|not a valid object name/i.test(String(error))) {
          throw new MergeError('Resolving conflicts here needs git 2.38 or newer. Update git and try again.');
        }
        throw error;
      });
      const { tree, entries, messages } = parseMergeTree(output);
      const unsupported = messages.filter(({ type }) => type.startsWith('CONFLICT') && !choices.has(type));
      if (unsupported.length > 0) {
        const paths = [...new Set(unsupported.flatMap((message) => message.paths.slice(0, 1)))];
        throw new MergeError(`Some conflicts involve moved files or folders, and can only be resolved in your clone: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ` and ${paths.length - 5} more` : ''}.`);
      }
      const conflicts = await Promise.all([...entries].map(async ([path, versions]): Promise<Conflict> =>
        ({ path, kind: (await isText(run, versions)) ? 'text' : 'choice', ...versions })));
      const merge = new Merge(folder, { clonePath, headSha, baseSha, baseBranch, headBranch, tree, conflicts });
      await merge.save();
      return merge;
    } catch (error) {
      await Merge.discard(root).catch(() => undefined);
      throw error;
    }
  }

  /** The text of one version of a file, or nothing where it does not exist. */
  async read(conflict: Conflict, version: 'ancestor' | 'head' | 'base'): Promise<string> {
    const entry = conflict[version];
    return entry ? this.run(['cat-file', 'blob', entry.oid]) : '';
  }

  /** The file on disk where a text conflict is resolved. Starts with what git merged, and keeps what was done before. */
  async workingFile(conflict: Conflict): Promise<string> {
    const folder = join(this.folder, 'files', String(this.conflicts.indexOf(conflict)));
    // Only the last part of the path, which may not be a valid name on this computer.
    const file = join(folder, (conflict.path.split('/').pop() ?? '').replace(/[<>:"|?*\\\p{Cc}]/gu, '_'));
    if (await stat(file).then(() => true, () => false)) return file;
    await mkdir(folder, { recursive: true });
    await writeFile(file, await gitBytes(['cat-file', 'blob', `${this.state.tree}:${conflict.path}`], this.options()));
    return file;
  }

  /** Takes what is in the working file. */
  async resolveWithFile(conflict: Conflict): Promise<void> {
    const oid = (await this.run(['hash-object', '-w', '--no-filters', '--', await this.workingFile(conflict)])).trim();
    const mode = conflict.head?.mode ?? conflict.base?.mode ?? '100644';
    await this.resolve(conflict, { mode, oid });
  }

  async resolveWithVersion(conflict: Conflict, version: 'head' | 'base'): Promise<void> {
    await this.resolve(conflict, conflict[version] ?? null);
  }

  async reopen(conflict: Conflict): Promise<void> {
    delete conflict.resolution;
    await this.save();
  }

  /** Writes the merge commit in the review's own repository. */
  async commit(): Promise<string> {
    if (this.left > 0) throw new MergeError('Some conflicts are not resolved yet.');
    const { headSha, baseSha, baseBranch, headBranch, tree, conflicts } = this.state;
    const identity = await this.identity();
    const env = { GIT_INDEX_FILE: join(this.folder, 'index') };
    await this.run(['read-tree', tree], { env });
    const lines = conflicts.map(({ path, resolution }) =>
      (resolution ? `${resolution.mode} ${resolution.oid}\t${path}\0` : `0 ${'0'.repeat(headSha.length)}\t${path}\0`));
    await this.run(['update-index', '-z', '--index-info'], { env, input: lines.join('') });
    const merged = (await this.run(['write-tree'], { env })).trim();
    return (await this.run(
      ['commit-tree', merged, '-p', headSha, '-p', baseSha, '-m', `Merge branch '${baseBranch}' into ${headBranch}`], { env: identity })).trim();
  }

  /** Adds the commit to the branch of the pull request. GitHub refuses it when the branch moved on meanwhile. */
  async push(commit: string, url: string, env?: Record<string, string>): Promise<void> {
    await this.run(['push', '--quiet', '--no-recurse-submodules', '--end-of-options', url, `${commit}:refs/heads/${this.headBranch}`], { env });
  }

  private async resolve(conflict: Conflict, resolution: Entry | null): Promise<void> {
    conflict.resolution = resolution;
    await this.save();
  }

  /** Who commits, as configured in the user's clone. */
  private async identity(): Promise<Record<string, string>> {
    const read = (name: string) => git(['config', name], { cwd: this.state.clonePath }).then((value) => value.trim(), () => '');
    const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
    if (!name || !email) {
      throw new MergeError('Git does not know your name and email, which every commit needs. Set them with "git config --global user.name" and "git config --global user.email".');
    }
    return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
  }

  private async save(): Promise<void> {
    const file = join(this.folder, 'state.json');
    await writeFile(`${file}.new`, JSON.stringify(this.state));
    await rename(`${file}.new`, file);
  }

  private run(args: string[], options: Partial<GitOptions> = {}): Promise<string> {
    return runner(this.folder)(args, options);
  }

  private options(): GitOptions {
    return { cwd: this.folder, gitDir: join(this.folder, 'repo.git') };
  }
}

type Run = (args: string[], options?: Partial<GitOptions>) => Promise<string>;

/** Runs git without hooks, in the repository of the merge. */
function runner(folder: string, signal?: AbortSignal): Run {
  return (args, options) =>
    git(['-c', `core.hooksPath=${join(folder, 'no-hooks')}`, ...args], { cwd: folder, gitDir: join(folder, 'repo.git'), signal, ...options });
}

type Versions = Pick<Conflict, 'ancestor' | 'head' | 'base'>;

/** Parses `git merge-tree --write-tree -z --messages`. */
export function parseMergeTree(output: string): { tree: string; entries: Map<string, Versions>; messages: { paths: string[]; type: string }[] } {
  const fields = output.split('\0');
  const tree = fields[0] ?? '';
  const entries = new Map<string, Versions>();
  let at = 1;
  for (; fields[at]; at++) {
    const [, mode = '', oid = '', stage, path = ''] = /^(\d+) ([0-9a-f]+) ([123])\t([^]*)$/.exec(fields[at] ?? '') ?? [];
    if (!path) throw new Error('git described the conflicts in an unknown way.');
    const versions = entries.get(path) ?? {};
    versions[stage === '1' ? 'ancestor' : stage === '2' ? 'head' : 'base'] = { mode, oid };
    entries.set(path, versions);
  }
  const messages: { paths: string[]; type: string }[] = [];
  for (at++; fields[at]; ) {
    const count = Number(fields[at++]);
    const paths = fields.slice(at, (at += count));
    messages.push({ paths, type: fields[at++] ?? '' });
    at++; // The same for people to read.
  }
  return { tree, entries, messages };
}

/** Whether both sides have the file as text that an editor can show and save without changing the rest of it. */
async function isText(run: Run, { ancestor, head, base }: Versions): Promise<boolean> {
  if (!head || !base || !regular.test(head.mode) || head.mode !== base.mode) return false;
  const texts = await Promise.all([ancestor, head, base].map(async (entry) => {
    if (!entry) return true;
    if (Number(await run(['cat-file', '-s', entry.oid])) > largestText) return false;
    const text = await run(['cat-file', 'blob', entry.oid]);
    // What is not UTF-8 decodes to the replacement character.
    return !text.includes('\0') && !text.includes('\ufffd');
  }));
  return texts.every(Boolean);
}
