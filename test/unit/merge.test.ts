import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Merge, type MergeRequest } from '../../src/conflicts/merge';
import { createConflicts, git, write, type Conflicts } from '../fixtures';

let fixture: Conflicts;
let root: string;
let request: MergeRequest;

beforeAll(() => { fixture = createConflicts(); });
afterAll(() => rmSync(fixture.root, { recursive: true, force: true, maxRetries: 5 }));
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(fixture.root, 'session-')));
  request = { clonePath: fixture.clone, headSha: fixture.headSha, baseBranch: 'main', headBranch: 'feature', fetchUrl: fixture.remote };
});

const find = (merge: Merge, path: string) => merge.conflicts.find((conflict) => conflict.path === path)!;
const show = (rev: string, cwd = fixture.remote) => execFileSync('git', ['show', rev], { cwd, encoding: 'utf8' });

describe('merging the base branch into a pull request', () => {
  it('finds the conflicts, resolves them and adds one merge commit to the branch', async () => {
    const merge = await Merge.start(root, request);
    expect(merge.conflicts.map(({ path, kind }) => [path, kind])).toEqual([
      ['added.txt', 'text'], ['data.bin', 'choice'], ['deleted here.txt', 'choice'], ['deleted-there.txt', 'choice'], ['latin1.txt', 'choice'], ['src/ação.ts', 'text'],
    ]);
    expect(merge.left).toBe(6);
    await expect(merge.commit()).rejects.toThrow('not resolved');

    const code = find(merge, 'src/ação.ts');
    expect(await merge.read(code, 'ancestor')).toContain('original');
    expect(await merge.read(code, 'head')).toContain('from the pull request');
    expect(await merge.read(code, 'base')).toContain('from main');
    const file = await merge.workingFile(code);
    expect(readFileSync(file, 'utf8')).toContain('<<<<<<<');
    writeFileSync(file, 'both\r\n');
    await merge.resolveWithFile(code);
    await merge.resolveWithVersion(find(merge, 'added.txt'), 'head');
    await merge.resolveWithVersion(find(merge, 'data.bin'), 'base');
    await merge.resolveWithVersion(find(merge, 'deleted here.txt'), 'head');
    await merge.resolveWithVersion(find(merge, 'latin1.txt'), 'head');

    // Survives a reload of the window.
    const resumed = (await Merge.resume(root, fixture.headSha))!;
    expect(resumed.left).toBe(1);
    expect(await resumed.workingFile(find(resumed, 'src/ação.ts'))).toBe(file);
    await resumed.resolveWithVersion(find(resumed, 'deleted-there.txt'), 'head');

    const before = git(fixture.clone, 'for-each-ref');
    const commit = await resumed.commit();
    await resumed.push(commit, fixture.remote);
    expect(git(fixture.remote, 'rev-parse', 'refs/heads/feature')).toBe(commit);
    expect(git(fixture.remote, 'log', '-1', '--format=%P|%s|%an|%ae', commit))
      .toBe(`${fixture.headSha} ${fixture.mainSha}|Merge branch 'main' into feature|Ana|ana@example.com`);
    expect(git(fixture.remote, '-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', commit).split('\n'))
      .toEqual(['added.txt', 'data.bin', 'deleted-there.txt', 'latin1.txt', 'only-main.txt', 'src/ação.ts']);
    expect(show(`${commit}:src/ação.ts`)).toBe('both\r\n');
    expect(show(`${commit}:only-main.txt`)).toBe('new in main\n');
    expect(git(fixture.clone, 'for-each-ref')).toBe(before);
    expect(git(fixture.clone, 'status', '--porcelain')).toBe('');
    git(fixture.remote, 'update-ref', 'refs/heads/feature', fixture.headSha);
  });

  it('never replaces commits that reached the branch meanwhile', async () => {
    const merge = await Merge.start(root, request);
    for (const conflict of merge.conflicts) await merge.resolveWithVersion(conflict, 'head');
    const newer = git(fixture.remote, 'commit-tree', `${fixture.headSha}^{tree}`, '-p', fixture.headSha, '-m', 'newer');
    git(fixture.remote, 'update-ref', 'refs/heads/feature', newer);
    await expect(merge.push(await merge.commit(), fixture.remote)).rejects.toThrow(/rejected|fetch first|non-fast-forward/);
    expect(git(fixture.remote, 'rev-parse', 'refs/heads/feature')).toBe(newer);
    git(fixture.remote, 'update-ref', 'refs/heads/feature', fixture.headSha);
  });

  it('works from a shallow clone', async () => {
    const shallow = join(root, 'shallow');
    git(root, 'clone', '-q', '--depth=1', `file://${fixture.remote}`, shallow);
    expect((await Merge.start(root, { ...request, clonePath: shallow })).left).toBe(6);
  });

  it('refuses conflicts between a file and a folder, and leaves nothing behind', async () => {
    const tree = join(root, 'tree');
    git(root, 'clone', '-q', '-b', 'feature', fixture.remote, tree);
    git(tree, 'rm', '-q', 'data.bin');
    write(tree, { 'data.bin/inside.txt': 'a folder now\n' });
    git(tree, 'add', '-A');
    git(tree, 'commit', '-qm', 'folder');
    git(tree, 'push', '-q', 'origin', 'HEAD:refs/heads/folder');
    await expect(Merge.start(root, { ...request, headSha: git(tree, 'rev-parse', 'HEAD') })).rejects.toThrow('in your clone');
    expect(await Merge.resume(root, fixture.headSha)).toBeUndefined();
  });

  it('forgets an unfinished merge of another version', async () => {
    await Merge.start(root, request);
    expect(await Merge.resume(root, 'f'.repeat(40))).toBeUndefined();
  });

  it('asks for a name and email when git has none', async () => {
    const merge = await Merge.start(root, request);
    for (const conflict of merge.conflicts) await merge.resolveWithVersion(conflict, 'head');
    git(fixture.clone, 'config', 'user.name', '');
    await expect(merge.commit()).rejects.toThrow('user.name');
    git(fixture.clone, 'config', 'user.name', 'Ana');
  });
});
