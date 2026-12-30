import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as vscode from 'vscode';
import type { ListNode, PullRequestList } from '../../../src/list/pullRequestList';
import type { ReviewSession } from '../../../src/review/session';
import { extensionId } from '../../extensionId';
import { inWorkbench, pressEscape } from '../webview';
import { folder, until } from '../window';

const menuLabel = 'Open in PR Navigator';

/** The items of the open menu. The chat keeps a hidden one around, which does not count. */
const menuItems = `[document, ...[...document.querySelectorAll('.shadow-root-host')].map((element) => element.shadowRoot)]
  .flatMap((root) => [...(root?.querySelectorAll('.monaco-menu .action-item') ?? [])])
  .filter((item) => item.getClientRects().length > 0 && item.querySelector('.action-label')?.textContent)`;

describe('a folder with several repositories', () => {
  let list: PullRequestList;

  before(async () => {
    const extension = vscode.extensions.getExtension<{ pullRequests: PullRequestList }>(extensionId);
    assert.ok(extension);
    ({ pullRequests: list } = await extension.activate());
    await vscode.commands.executeCommand('prNavigator.signIn');
  });

  const inside = (name: string) => vscode.Uri.joinPath(folder('projects'), name);
  const labels = (nodes: ListNode[]) => nodes.map((node) => list.getTreeItem(node).label);
  const groups = ['Waiting for My Review', 'Created by Me', 'All Open'];

  /** Right-clicks a row of the explorer and returns what the menu offers, after clicking on one of its items. */
  const rightClick = async (name: string, choose?: string): Promise<string[]> => {
    await vscode.commands.executeCommand('workbench.view.explorer');
    await until(`${name} in the explorer`, () => inWorkbench<boolean>(`
      const row = document.querySelector('.explorer-folders-view .monaco-list-row[aria-label^="${name}"]');
      if (!row) return undefined;
      const { x, y } = row.getBoundingClientRect();
      row.querySelector('.label-name').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 40, clientY: y + 5 }));
      return true;`));
    const items = await until('the menu', () => inWorkbench<string[]>(`
      const labels = ${menuItems}.map((item) => item.querySelector('.action-label').textContent);
      return labels.length > 0 ? labels : undefined;`));
    if (choose) {
      // Menus ignore clicks right after they open.
      await new Promise((done) => setTimeout(done, 300));
      await inWorkbench(`
        const item = ${menuItems}.find((candidate) => candidate.querySelector('.action-label').textContent === ${JSON.stringify(choose)});
        for (const type of ['mouseover', 'mousedown', 'mouseup']) item?.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));`);
    } else {
      await pressEscape();
    }
    await until('the menu to close', async () => (await inWorkbench<boolean>(`return ${menuItems}.length === 0;`)) || undefined, 5000);
    return items;
  };

  it('explains how to pick one', async () => {
    assert.deepEqual(await list.getChildren(), []);
    assert.equal(list.state, 'severalRepositories');
  });

  it('offers the menu item only on repositories, and lists the pull requests of the one it is used on', async () => {
    assert.ok(!(await rightClick('notes')).includes(menuLabel));
    assert.ok((await rightClick('demo', menuLabel)).includes(menuLabel));
    await until('the repository', () => list.view?.title === 'demo' && list.view.visible ? true : undefined);
    const roots = await list.getChildren();
    assert.equal(list.state, 'ready');
    assert.deepEqual(labels(roots), groups);
  });

  it('opens a pull request of that repository without leaving the folder first', async () => {
    const [review] = await list.getChildren();
    const [pullRequest] = await list.getChildren(review);
    assert.ok(pullRequest);
    const { command } = list.getTreeItem(pullRequest);
    assert.ok(command);
    const session = await vscode.commands.executeCommand<ReviewSession | undefined>(command.command, ...(command.arguments ?? []) as unknown[]);
    assert.equal(session?.pullRequest.repo, 'demo');
    assert.equal(vscode.workspace.workspaceFolders?.length, 1);
  });

  it('switches to another repository', async () => {
    await vscode.commands.executeCommand('prNavigator.openRepository', inside('other'));
    assert.deepEqual(labels(await list.getChildren()), groups);
    assert.equal(list.view?.title, 'other');
  });

  it('keeps the current repository when another one is not on GitHub', async () => {
    await vscode.commands.executeCommand('prNavigator.openRepository', inside('local'));
    await list.getChildren();
    assert.equal(list.view?.title, 'other');
  });

  it('reveals the repository when it has several remotes on GitHub', async () => {
    execFileSync('git', ['remote', 'add', 'fork', 'https://github.com/octo/other.git'], { cwd: inside('demo').fsPath });
    await vscode.commands.executeCommand('prNavigator.openRepository', inside('demo'));
    assert.deepEqual(labels(await list.getChildren()), ['octo/demo', 'octo/other']);
    assert.equal(list.view?.title, 'Pull Requests');
    const [selected] = list.view?.selection ?? [];
    assert.ok(selected);
    assert.equal(list.getTreeItem(selected).label, 'octo/demo');
  });

  it('notices a new clone', async () => {
    execFileSync('git', ['init', '-q', 'fresh'], { cwd: folder('projects').fsPath });
    await until('the new clone in the menu', async () => (await rightClick('fresh')).includes(menuLabel) || undefined);
  });
});
