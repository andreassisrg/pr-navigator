import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGitHubRemote, type RepositoryId } from '../github/remote';
import { git } from './git';

export interface LocalRepository extends RepositoryId {
  clonePath: string;
}

/** The distinct GitHub repositories that the given folders have as remotes. */
export async function findGitHubRepositories(folders: readonly string[]): Promise<LocalRepository[]> {
  const found = new Map<string, LocalRepository>();
  for (const folder of folders) {
    let remotes: string;
    let clonePath: string;
    try {
      clonePath = (await git(['rev-parse', '--show-toplevel'], { cwd: folder })).trim();
      remotes = await git(['config', '--get-regexp', '^remote\\..*\\.url$'], { cwd: folder });
    } catch {
      continue; // Not a repository, or one without remotes.
    }
    for (const line of remotes.split('\n')) {
      const id = parseGitHubRemote(line.slice(line.indexOf(' ') + 1));
      if (id) found.set(`${clonePath}\n${id.owner}/${id.repo}`.toLowerCase(), { ...id, clonePath });
    }
  }
  return [...found.values()];
}

/** How many levels below an open folder repositories are looked for. */
export const searchDepth = 3;

/** The repositories at or below a folder. Those inside of another repository are left out. */
export async function findRepositoryFolders(folder: string, depth = searchDepth): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  // A file in worktrees and submodules, a folder otherwise.
  if (entries.some(({ name }) => name === '.git')) return [folder];
  if (depth === 0) return [];
  const inside = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules');
  return (await Promise.all(inside.map(({ name }) => findRepositoryFolders(join(folder, name), depth - 1)))).flat();
}
