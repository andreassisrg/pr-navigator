import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findRepositoryFolders } from '../../src/git/repositories';
import { write } from '../fixtures';

describe('findRepositoryFolders', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'prr-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const find = async (folder = root) => (await findRepositoryFolders(folder)).sort();

  it('finds clones and worktrees at several levels, and skips other folders', async () => {
    write(root, {
      'api/.git/HEAD': '', 'worktree/.git': 'gitdir: elsewhere', 'team/web/.git/HEAD': '', 'notes/todo.txt': '',
      '.cache/tool/.git/HEAD': '', 'node_modules/library/.git/HEAD': '', 'a/b/c/d/.git/HEAD': '',
    });
    expect(await find()).toEqual([join(root, 'api'), join(root, 'team', 'web'), join(root, 'worktree')]);
  });

  it('does not look inside of a repository', async () => {
    write(root, { '.git/HEAD': '', 'submodule/.git': '' });
    expect(await find()).toEqual([root]);
  });

  it('finds nothing in a folder that does not exist', async () => expect(await find(join(root, 'missing'))).toEqual([]));
});
