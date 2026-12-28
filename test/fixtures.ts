import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ReviewSession, SessionRequest, SessionStore } from '../src/review/session';

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export function write(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

export interface Fixture {
  root: string;
  /** Stands in for the repository on GitHub. */
  remote: string;
  /** The user's clone, on `main`, which never fetched the pull request. */
  clone: string;
  baseSha: string;
  headSha: string;
}

/** Pushes a declaration far down the file, where moving to it is a jump worth remembering in the history. */
export const padding = '// padding\n'.repeat(80);

/** Settings the repository tracks, which the review extends on disk to keep both Maven projects apart. */
export const committedSettings = '{\n  // Team settings, "quoted"\n  "files.associations": { "*.url": "http://example.com/*x*/" },\n  "files.readonlyInclude": {},\n  "files": { "readonlyInclude": { "**": false } },\n}\n';

/** A pull request that adds, deletes, renames and modifies files, while `main` moved on. */
export function createFixture(): Fixture {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'prr-')));
  const remote = join(root, 'remote');
  const clone = join(root, 'clone');
  mkdirSync(remote);
  git(remote, 'init', '-q', '-b', 'main');
  git(remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(remote, 'config', 'core.autocrlf', 'false');
  write(remote, {
    'tsconfig.json': '{"compilerOptions":{"strict":true,"module":"commonjs","target":"es2020"},"include":["src"]}\n',
    'src/shared.ts': 'export function shared() {\n  return 1;\n}\n',
    'src/legacy.ts': padding + 'export function legacy() {\n  return "old";\n}\n',
    'src/before.ts': 'export const renamed = [\n  "a long enough file",\n  "for git to detect",\n  "this as a rename",\n];\n',
    'src/usage.ts': 'import { shared } from "./shared";\n' + padding + 'function local() {\n  return shared();\n}\n' + padding + 'export const used = local();\n',
    'src/main.ts': 'import { shared } from "./shared";\nimport { legacy } from "./legacy";\nexport const value = [shared(), legacy()];\n',
  });
  git(remote, 'add', '-A');
  git(remote, 'commit', '-qm', 'first');
  write(remote, { 'README.md': 'base\n', 'pom.xml': '<project/>\n', '.vscode/settings.json': committedSettings });
  git(remote, 'add', '-A');
  git(remote, 'commit', '-qm', 'base');
  const baseSha = git(remote, 'rev-parse', 'HEAD');
  git(remote, 'checkout', '-qb', 'feature');
  git(remote, 'rm', '-q', 'src/legacy.ts');
  git(remote, 'mv', 'src/before.ts', 'src/after.ts');
  write(remote, {
    'src/modern.ts': padding.replaceAll('padding', 'filler') + 'export function modern() {\n  return "new";\n}\n',
    'src/main.ts': 'import { shared } from "./shared";\nimport { modern } from "./modern";\nexport const value = [shared(), modern()];\n',
  });
  git(remote, 'add', '-A');
  git(remote, 'commit', '-qm', 'head');
  const headSha = git(remote, 'rev-parse', 'HEAD');
  git(remote, 'update-ref', 'refs/pull/7/head', headSha);
  git(remote, 'checkout', '-q', 'main');
  git(remote, 'branch', '-qD', 'feature');
  git(root, 'clone', '-q', remote, clone);
  write(remote, { 'later.txt': 'main moved on\n' });
  git(remote, 'add', '-A');
  git(remote, 'commit', '-qm', 'later');
  return { root, remote, clone, baseSha, headSha };
}

export interface Conflicts {
  root: string;
  remote: string;
  clone: string;
  /** Where the pull request left `main`. */
  baseSha: string;
  mainSha: string;
  headSha: string;
}

/** A pull request from `feature` that conflicts with what happened on `main`, in every way that can be resolved in the review. */
export function createConflicts(): Conflicts {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'prc-')));
  const remote = join(root, 'remote');
  const clone = join(root, 'clone');
  mkdirSync(remote);
  git(remote, 'init', '-q', '-b', 'main');
  git(remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(remote, 'config', 'core.autocrlf', 'false');
  const side = (name: string, byte: number, extra: Record<string, string>) => {
    write(remote, { 'src/ação.ts': `export const first = 1;\nexport const text = '${name}';\nexport const last = 3;\n`, ...extra });
    writeFileSync(join(remote, 'data.bin'), Buffer.from([0, byte]));
    writeFileSync(join(remote, 'latin1.txt'), Buffer.from([0x63, 0xe7, byte, 0x0a]));
    return commit(name);
  };
  const commit = (message: string) => {
    git(remote, 'add', '-A');
    git(remote, 'commit', '-qm', message);
    return git(remote, 'rev-parse', 'HEAD');
  };
  const baseSha = side('original', 0x61, { 'deleted here.txt': 'a\n', 'deleted-there.txt': 'b\n' });
  git(remote, 'checkout', '-qb', 'feature');
  git(remote, 'rm', '-q', 'deleted here.txt');
  const headSha = side('from the pull request', 0x62, { 'deleted-there.txt': 'changed\n', 'added.txt': 'one\n' });
  git(remote, 'checkout', '-q', 'main');
  git(remote, 'rm', '-q', 'deleted-there.txt');
  const mainSha = side('from main', 0x63, { 'deleted here.txt': 'changed\n', 'added.txt': 'two\n', 'only-main.txt': 'new in main\n' });
  git(root, 'clone', '-q', remote, clone);
  git(clone, 'config', 'user.name', 'Ana');
  git(clone, 'config', 'user.email', 'ana@example.com');
  return { root, remote, clone, baseSha, mainSha, headSha };
}

export type Push = Pick<Fixture, 'headSha' | 'baseSha'>;

const added = (count: number) => '// added\n'.repeat(count);
/** The lines that each version adds above `modern` in the pull request and `legacy` in the base. */
export const shifted = { push: 5, forcePush: 9 };

/** More commits on top of the pull request: one file moves down and is renamed, others appear and disappear. */
export function push({ remote, headSha, baseSha }: Fixture): Push {
  git(remote, 'checkout', '-q', '--detach', headSha);
  git(remote, 'mv', 'src/modern.ts', 'src/latest.ts');
  git(remote, 'rm', '-q', 'src/after.ts');
  write(remote, {
    'src/latest.ts': added(shifted.push) + padding.replaceAll('padding', 'filler') + 'export function modern() {\n  return "newer";\n}\n',
    'src/main.ts': '// Second push\nimport { shared } from "./shared";\nimport { modern } from "./latest";\nexport const value = [shared(), modern()];\n',
    'src/extra.ts': 'export const extra = 1;\n',
  });
  return { headSha: commitAll(remote, 'second push'), baseSha };
}

/** The pull request rewritten on top of a newer `main`, so that both sides change. */
export function forcePush({ remote, headSha }: Fixture): Push {
  git(remote, 'checkout', '-q', '--detach', 'main');
  write(remote, { 'src/legacy.ts': added(shifted.forcePush) + padding + 'export function legacy() {\n  return "older";\n}\n' });
  const baseSha = commitAll(remote, 'main changed too');
  git(remote, 'checkout', '-q', headSha, '--', 'src/modern.ts', 'src/main.ts');
  git(remote, 'rm', '-q', 'src/legacy.ts');
  write(remote, { 'src/modern.ts': added(shifted.forcePush) + padding.replaceAll('padding', 'filler') + 'export function modern() {\n  return "rewritten";\n}\n' });
  return { headSha: commitAll(remote, 'rewritten'), baseSha };
}

function commitAll(remote: string, message: string): string {
  git(remote, 'add', '-A');
  git(remote, 'commit', '-qm', message);
  const sha = git(remote, 'rev-parse', 'HEAD');
  git(remote, 'checkout', '-q', 'main');
  return sha;
}

export function removeFixture(fixture: Pick<Fixture, 'root'>): void {
  rmSync(fixture.root, { recursive: true, force: true, maxRetries: 5 });
}

/** Prepares a session and checks out its files, like opening its window does. */
export async function openSession(store: SessionStore, request: SessionRequest): Promise<ReviewSession> {
  const entered = await store.enter(await store.prepare(request));
  if (!entered) throw new Error('The session was not prepared');
  await entered.lease.release();
  if (entered.problem) throw entered.problem as Error;
  return entered.session;
}
