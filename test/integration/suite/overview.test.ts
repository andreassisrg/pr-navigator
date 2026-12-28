import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { FileTreeNode } from '../../../src/overview/fileTree';
import type { ReviewWindow } from '../../../src/review/reviewWindow';
import { folder, until } from '../window';
import { extensionId } from '../../extensionId';

// This window is not trusted.
describe('the overview of the review window', () => {
  let review: ReviewWindow;
  const run = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(command, ...args);
  const answer = async (mode: string) => {
    const { apiUrl } = JSON.parse(process.env['PR_NAVIGATOR_TEST'] ?? '') as { apiUrl: string };
    await fetch(`${apiUrl}/test/${mode}`);
  };
  const activeTab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
  const shows = (path: string) => until(path, () => review.changedFiles.current?.path === path || undefined, 5000)
    .catch(() => assert.equal(review.changedFiles.current?.path, path));
  const files = (node?: FileTreeNode): FileTreeNode[] =>
    review.changedFiles.getChildren(node).flatMap((child) => [child, ...files(child)]);
  const bar = () => {
    const { pullRequest, merge, checks } = review.overview.status;
    return [pullRequest.text, merge.text, checks.text];
  };
  const pulls = async (path: string) => {
    const { apiUrl } = JSON.parse(process.env['PR_NAVIGATOR_TEST'] ?? '') as { apiUrl: string };
    return (await fetch(`${apiUrl}/pulls/${path}`)).json() as Promise<{ viewed: string[] }>;
  };

  before(async () => {
    const extension = vscode.extensions.getExtension<ReviewWindow>(extensionId);
    assert.ok(extension);
    review = await extension.activate();
    assert.equal(vscode.workspace.isTrusted, false);
  });

  it('shows the changed files as a tree, telling every kind of change apart', () => {
    const outline = files().map((node) => {
      const { label, description, resourceUri } = review.changedFiles.getTreeItem(node);
      assert.ok(resourceUri);
      const decoration = review.changedFiles.provideFileDecoration(resourceUri);
      return [label as string, description as string, decoration?.badge, decoration?.color?.id.split('.').pop()].filter(Boolean).join(' | ');
    });
    assert.deepEqual(outline, [
      'assets',
      'data.bin | Binary | M | modifiedForeground',
      'fresh.bin | Binary | A | addedForeground',
      'logo.png | Binary | M | modifiedForeground',
      'new.png | Binary | A | addedForeground',
      'old.png | Binary | D | deletedForeground',
      'src',
      'app',
      'legacy.ts | D | deletedForeground',
      'main.ts | M | modifiedForeground',
      'modern.ts | A | addedForeground',
      'shared',
      'after.ts | ← src/shared/before.ts | R | renamedForeground',
      'huge.txt | M | modifiedForeground',
    ]);
    assert.equal(review.changedFiles.provideFileDecoration(vscode.Uri.joinPath(folder('PR #9'), 'src/app/main.ts')), undefined);
  });

  it('opens every kind of file, following it in the tree', async function () {
    // Each file has a limit of its own below. All of them together take a while on the slower machines of GitHub.
    this.timeout(120_000);
    for (const node of files()) {
      const { command } = review.changedFiles.getTreeItem(node);
      if (node.kind !== 'file' || !command) continue;
      const started = Date.now();
      await run(command.command, ...(command.arguments ?? []) as unknown[]);
      await shows(node.file.path);
      const { activeTab } = vscode.window.tabGroups.activeTabGroup;
      // Without text, a file that exists on one side only opens by itself.
      const alone = node.file.binary && node.file.status !== 'modified';
      assert.equal(activeTab?.label, alone ? node.name : `${node.name} (PR #9)`);
      const took = Date.now() - started;
      // Two million lines take VS Code itself up to half a minute on the slowest machines of GitHub.
      assert.ok(took < (node.file.path === 'huge.txt' ? 60_000 : 15_000), `${node.file.path} took ${took} ms`);
    }
  });

  it('goes to the next and previous changed files and stops at the ends', async () => {
    await run('prNavigator.openChangedFile', 'src/app/legacy.ts');
    await shows('src/app/legacy.ts');
    await run('prNavigator.nextChangedFile');
    await shows('src/app/main.ts');
    await run('prNavigator.nextChangedFile');
    await shows('src/app/modern.ts');
    await run('prNavigator.previousChangedFile');
    await shows('src/app/main.ts');
    await run('prNavigator.openChangedFile', 'huge.txt');
    await shows('huge.txt');
    await run('prNavigator.nextChangedFile');
    await shows('huge.txt');
  });

  it('asks to sign in without a session, then shows the pull request, its merge status and its checks', async () => {
    assert.deepEqual(bar(), ['$(warning) #9', '', '']);
    await run('prNavigator.signIn');
    assert.deepEqual(bar(), ['$(git-pull-request) #9 Draft', '$(git-merge) Conflicts', '$(error) 1 failed']);
    assert.equal(review.overview.status.checks.tooltip, '1 failed, 1 pending, 1 neutral, 2 passed');
  });

  it('lists the checks', async () => {
    let listed: string[] = [];
    review.overview.choose = (items) => { listed = items.map(({ label }) => label); return Promise.resolve(undefined); };
    await run('prNavigator.showChecks');
    assert.deepEqual(listed, ['$(error) test', '$(clock) build', '$(circle-slash) docs', '$(pass) legacy-ci', '$(pass) lint']);
  });

  it('keeps what it had when GitHub is unreachable, and recovers', async () => {
    await answer('overview-offline');
    await run('prNavigator.refreshOverview');
    assert.deepEqual(bar(), ['$(warning) #9 Draft', '$(git-merge) Conflicts', '$(error) 1 failed']);
    assert.match(review.overview.status.pullRequest.tooltip as string, /Could not reach GitHub/);
    await answer('overview-finished');
    await pulls('test/BLOCKED');
    await run('prNavigator.refreshOverview');
    assert.deepEqual(bar(), ['$(git-pull-request) #9 Draft', '$(git-pull-request-draft) Not ready', '$(error) 1 failed']);
    assert.equal(review.overview.status.checks.tooltip, '1 failed, 1 neutral, 3 passed');
  });

  it('shows the pull request in a page that cannot run anything', async () => {
    await run('prNavigator.showPullRequest');
    const { panel } = review.overview;
    assert.ok(panel);
    const { enableScripts, enableCommandUris, enableForms, localResourceRoots } = panel.webview.options;
    assert.deepEqual([enableScripts, enableCommandUris, enableForms, localResourceRoots], [false, false, false, []]);
    assert.match(panel.webview.html, /<h2>Why<\/h2>/);
    assert.match(panel.webview.html, /actions\/runs\/1\/job\/2/);
    assert.doesNotMatch(panel.webview.html, /<script|href="command:/);
    await until('the page', () => activeTab()?.input instanceof vscode.TabInputWebview || undefined, 5000);
  });

  it('marks files as viewed on GitHub, and takes the check back when that fails', async () => {
    const node = files().find((candidate) => candidate.kind === 'file' && candidate.file.path === 'src/app/main.ts')!;
    const look = () => {
      const { checkboxState, resourceUri } = review.changedFiles.getTreeItem(node);
      return [(checkboxState as { state: number }).state, review.changedFiles.provideFileDecoration(resourceUri!)?.color?.id, review.changedFiles.status.text];
    };
    await until('the marks from GitHub', () => review.changedFiles.status.text === '$(eye) 1/10' || undefined, 5000);
    assert.deepEqual(look(), [0, 'prNavigator.modifiedForeground', '$(eye) 1/10']);
    await run('prNavigator.openChangedFile', 'src/app/main.ts');
    await shows('src/app/main.ts');
    await run('prNavigator.markViewed');
    assert.deepEqual(look(), [1, 'prNavigator.viewedForeground', '$(eye) 2/10']);
    assert.deepEqual((await pulls('state')).viewed, ['huge.txt', 'src/app/main.ts']);
    await run('prNavigator.unmarkViewed');
    assert.deepEqual(look(), [0, 'prNavigator.modifiedForeground', '$(eye) 1/10']);
    await pulls('test/refuse');
    await run('prNavigator.markViewed');
    assert.deepEqual(look(), [0, 'prNavigator.modifiedForeground', '$(eye) 1/10']);
    assert.deepEqual((await pulls('state')).viewed, ['huge.txt']);
  });
});
