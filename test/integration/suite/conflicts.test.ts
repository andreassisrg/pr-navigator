import * as assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Conflict } from '../../../src/conflicts/merge';
import type { ReviewWindow } from '../../../src/review/reviewWindow';
import { extensionId } from '../../extensionId';
import { git } from '../../fixtures';
import { folder, until } from '../window';

describe('resolving the conflicts of a pull request', () => {
  const { fetchUrl: remote, apiUrl } = JSON.parse(process.env['PR_NAVIGATOR_TEST'] ?? '') as { fetchUrl: string; apiUrl: string };
  const run = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(command, ...args);
  const branch = () => git(remote, 'rev-parse', 'feature');
  let review: ReviewWindow;
  const asked: object[] = [];

  const mergeTab = () => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input as { result?: vscode.Uri } | undefined;
    return input?.result;
  };
  const opens = (name: string) => until(`the merge editor of ${name}`, () => mergeTab()?.path.endsWith(`/${name}`) || undefined);
  const conflict = (path: string) => review.conflicts.getChildren().find((node): node is Conflict => node !== 'push' && node.path === path)!;
  const type = async (text: string) => {
    const result = mergeTab()!;
    const document = await vscode.workspace.openTextDocument(result);
    // The merge editor first puts there what does not conflict.
    await until('the result', () => !document.getText().includes('<<<<<<<') || undefined, 5000);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(result, new vscode.Range(0, 0, document.lineCount, 0), text);
    assert.ok(await vscode.workspace.applyEdit(edit));
  };
  /** VS Code notices a moment after an edit that no conflict is left. Until then it asks, which nobody answers here. */
  const accept = async () => {
    const before = review.conflicts.notPushed;
    await until('the result to be accepted', async () => {
      await run('prNavigator.markConflictResolved');
      return review.conflicts.notPushed > before || undefined;
    });
  };

  before(async () => {
    review = await vscode.extensions.getExtension<ReviewWindow>(extensionId)!.activate();
    review.conflicts.confirmPush = (question) => { asked.push(question); return Promise.resolve(asked.length > 1); };
    await run('prNavigator.signIn');
  });

  it('says that there are conflicts, without touching anything', () => {
    assert.equal(review.overview.status.merge.text, '$(git-merge) Conflicts');
    assert.deepEqual(review.conflicts.getChildren(), []);
  });

  it('opens the merge editor with both versions, in the only files that can be edited', async function () {
    this.timeout(60_000);
    await run('prNavigator.resolveConflicts');
    await opens('added.txt');
    assert.equal(review.conflicts.getChildren().length, 6);
    await type('one and two\n');
    await accept();
    // Goes on with the next one.
    await opens('ação.ts');
    const { input1, input2, base } = vscode.window.tabGroups.activeTabGroup.activeTab?.input as Record<string, vscode.Uri>;
    const read = async (uri?: vscode.Uri) => (await vscode.workspace.openTextDocument(uri!)).getText();
    assert.match(await read(base), /original/);
    assert.match(await read(input1), /from the pull request/);
    assert.match(await read(input2), /from main/);
    await type('merged\n');
    await accept();
    assert.equal(review.conflicts.notPushed, 2);

    await vscode.window.showTextDocument(vscode.Uri.joinPath(folder('PR #11'), 'src/ação.ts'));
    await run('type', { text: 'Z' });
    assert.ok(vscode.workspace.textDocuments.every(({ isDirty }) => !isDirty));
  });

  it('asks which version to keep for the other files', async () => {
    const offered: Record<string, (string | undefined)[]> = {};
    review.conflicts.chooseVersion = (items, title) => {
      offered[title] = items.map(({ detail }) => detail);
      return Promise.resolve(items[title === 'data.bin' ? 1 : 0]);
    };
    for (const path of ['data.bin', 'deleted here.txt', 'deleted-there.txt', 'latin1.txt']) await run('prNavigator.openConflict', conflict(path));
    assert.deepEqual(offered, {
      'data.bin': [undefined, undefined], 'deleted here.txt': ['Deletes the file', undefined],
      'deleted-there.txt': [undefined, 'Deletes the file'], 'latin1.txt': [undefined, undefined],
    });
    assert.equal(review.conflicts.getChildren().at(-1), 'push');
  });

  it('pushes only after the user agrees, and then shows the new version', async function () {
    this.timeout(60_000);
    const before = branch();
    await run('prNavigator.pushMerge');
    assert.deepEqual(asked, [{ owner: 'octo', repo: 'boat', branch: 'feature', number: 11, author: 'someone', baseBranch: 'main', files: 6 }]);
    assert.equal(branch(), before);

    await fetch(`${apiUrl}/pulls/test/CLEAN`);
    await run('prNavigator.pushMerge');
    const after = branch();
    assert.equal(git(remote, 'log', '-1', '--format=%P', after), `${before} ${git(remote, 'rev-parse', 'main')}`);
    assert.equal(git(remote, 'show', `${after}:added.txt`), 'one and two');
    assert.equal(git(remote, 'show', `${after}:src/ação.ts`), 'merged');
    assert.equal(git(folder('PR #11').fsPath, 'rev-parse', 'HEAD'), after);
    assert.deepEqual(review.conflicts.getChildren(), []);
    assert.ok(!readdirSync(join(folder('PR #11').fsPath, '..')).includes('merge'));
    await until('the new status', () => review.overview.status.merge.text === '$(pass) Ready to merge' || undefined, 5000);
  });

  it('goes back to the project that the review took the place of', async () => {
    const opened: string[] = [];
    const environment = review.windows['environment'];
    environment.openWindow = (target) => { opened.push(target.fsPath); return Promise.resolve(); };
    await run('prNavigator.backToProject');
    assert.equal(opened.length, 1);
    assert.match(opened[0] ?? '', /clone$/);
  });
});
