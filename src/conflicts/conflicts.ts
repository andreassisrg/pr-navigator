import { readFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { Environment } from '../environment';
import type { GitHubClient } from '../github/client';
import type { MergeInfo } from '../github/merge';
import { ask, notify } from '../notify';
import type { Overview } from '../overview/overview';
import type { ReviewUpdates } from '../review/reviewUpdates';
import type { ReviewSession } from '../review/session';
import { plainText, withoutIcons } from '../treeMessages';
import { Merge, MergeError, type Conflict } from './merge';

type Client = Pick<GitHubClient, 'getMergeInfo'>;
export type ConflictNode = Conflict | 'push';
interface VersionItem extends vscode.QuickPickItem { version: 'head' | 'base' }

const viewId = 'prNavigator.conflicts';
/** One version of a file in conflict, as git has it. */
const versionScheme = 'pr-navigator-conflict';
const markers = /^(?:<{7}|>{7})(?: |$)/m;

/** Resolves the conflicts of the pull request with its base branch, and pushes the result when the user agrees. */
export class Conflicts implements vscode.TreeDataProvider<ConflictNode> {
  /** Replaced in tests, which cannot click. */
  confirmPush = askToPush;
  chooseVersion: (items: VersionItem[], title: string) => Thenable<VersionItem | undefined> = (items, title) => vscode.window.showQuickPick(items, { title });
  merge: Merge | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private tree?: vscode.TreeView<ConflictNode>;
  private busy = false;
  /** The merge editor is being closed because its result was accepted. */
  private accepting = false;

  constructor(
    private readonly session: ReviewSession, private readonly environment: Environment, private readonly client: Client,
    private readonly overview: Overview, private readonly updates: ReviewUpdates, private readonly report: (error: unknown) => void,
  ) {}

  async register(): Promise<vscode.Disposable> {
    const { root, pullRequest } = this.session;
    this.merge = await Merge.resume(root, pullRequest.headSha);
    const tree = vscode.window.createTreeView(viewId, { treeDataProvider: this });
    this.tree = tree;
    this.show();
    const command = (name: string, run: (node?: Conflict) => Promise<unknown>) =>
      vscode.commands.registerCommand(`prNavigator.${name}`, (node?: Conflict) => this.alone(() => run(node)));
    return vscode.Disposable.from(
      tree,
      this.changed,
      vscode.workspace.registerTextDocumentContentProvider(versionScheme, { provideTextDocumentContent: (uri) => this.readVersion(uri) }),
      this.overview.onDidChange(() => this.show()),
      this.updates.onDidUpdate(() => void this.sessionChanged().catch(this.report)),
      vscode.window.tabGroups.onDidChangeTabs(({ closed }) => { for (const tab of closed) void this.closed(tab).catch(this.report); }),
      command('resolveConflicts', () => this.start()),
      command('openConflict', async (conflict) => { if (conflict) await this.open(conflict); }),
      command('markConflictResolved', () => this.accept()),
      command('reopenConflict', async (conflict) => { if (conflict) await this.reopen(conflict); }),
      command('pushMerge', () => this.push()),
    );
  }

  /** Resolved files that are not on GitHub yet. */
  get notPushed(): number {
    return this.merge ? this.merge.conflicts.length - this.merge.left : 0;
  }

  getChildren(node?: ConflictNode): ConflictNode[] {
    if (node || !this.merge) return [];
    return [...this.merge.conflicts, ...(this.merge.left === 0 ? ['push' as const] : [])];
  }

  // Labels, descriptions and tooltips stay plain strings: paths are untrusted.
  getTreeItem(node: ConflictNode): vscode.TreeItem {
    if (node === 'push') {
      const item = new vscode.TreeItem('Commit and Push...');
      item.iconPath = new vscode.ThemeIcon('cloud-upload');
      item.command = { command: 'prNavigator.pushMerge', title: 'Commit and Push' };
      return item;
    }
    const path = plainText(node.path);
    const at = path.lastIndexOf('/');
    const resolved = node.resolution !== undefined;
    const item = new vscode.TreeItem(path.slice(at + 1));
    item.id = node.path;
    item.description = path.slice(0, Math.max(at, 0));
    item.tooltip = `${path}\n${resolved ? 'Resolved' : 'Has conflicts'}`;
    item.accessibilityInformation = { label: `${path}, ${resolved ? 'resolved' : 'has conflicts'}` };
    item.iconPath = resolved ? new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed')) : new vscode.ThemeIcon('git-merge', new vscode.ThemeColor('charts.yellow'));
    item.contextValue = resolved ? 'resolved' : 'conflict';
    item.command = { command: 'prNavigator.openConflict', title: 'Resolve', arguments: [node] };
    return item;
  }

  /** One thing at a time: each step depends on the one before. */
  private async alone(work: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await work();
    } catch (error) {
      this.report(error);
    } finally {
      this.busy = false;
      this.show();
    }
  }

  private async start(): Promise<void> {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Finding the conflicts', cancellable: true },
      async (_progress, cancellation) => {
        const controller = new AbortController();
        cancellation.onCancellationRequested(() => controller.abort());
        const { root, clonePath, pullRequest } = this.session;
        const { head, baseBranch } = await this.latest();
        const source = await this.environment.fetchSource(pullRequest);
        try {
          this.merge = await Merge.start(root, {
            clonePath, headSha: pullRequest.headSha, baseBranch, headBranch: head.branch, ...source, signal: controller.signal,
          });
        } catch (error) {
          if (!controller.signal.aborted) throw error;
        }
      },
    );
    if (this.merge?.conflicts.length === 0) {
      await this.discard();
      void notify.info('This pull request no longer has conflicts.');
      return this.refreshOverview();
    }
    const [first] = this.merge?.conflicts ?? [];
    if (first?.kind === 'text') await this.open(first);
  }

  /** What GitHub says now, when the review can still add to the branch. */
  private async latest(): Promise<MergeInfo & Required<Pick<MergeInfo, 'head'>>> {
    const info = await this.client.getMergeInfo(this.session.pullRequest);
    const { head, headSha, status, canPush } = info;
    if (status === 'merged' || status === 'closed') throw new MergeError('This pull request is no longer open.');
    if (headSha !== this.session.pullRequest.headSha) throw new MergeError('This pull request has new commits. Update the review, and then resolve its conflicts.');
    if (!head || !canPush) throw new MergeError('Your GitHub account cannot push to the branch of this pull request.');
    return { ...info, head };
  }

  private async open(conflict: Conflict): Promise<void> {
    const { merge } = this;
    if (!merge) return;
    if (conflict.kind === 'choice') return this.choose(merge, conflict);
    if (conflict.resolution !== undefined) await merge.reopen(conflict);
    const name = conflict.path.split('/').pop() ?? '';
    const version = (key: 'ancestor' | 'head' | 'base') =>
      vscode.Uri.from({ scheme: versionScheme, path: `/${conflict[key]?.oid ?? 'none'}/${name}` });
    const output = vscode.Uri.file(await merge.workingFile(conflict));
    try {
      await vscode.commands.executeCommand('_open.mergeEditor', {
        base: version('ancestor'),
        input1: { uri: version('head'), title: 'Pull Request', description: merge.headBranch, detail: '' },
        input2: { uri: version('base'), title: 'Base Branch', description: merge.baseBranch, detail: '' },
        output,
      });
    } catch {
      // Not part of the official API. The file still has both versions between markers.
      await vscode.window.showTextDocument(output, { preview: false });
    }
  }

  private async choose(merge: Merge, conflict: Conflict): Promise<void> {
    const items = (['head', 'base'] as const).map((version): VersionItem => ({
      version,
      label: version === 'head' ? 'Keep the version of the pull request' : 'Keep the version of the base branch',
      description: withoutIcons(version === 'head' ? merge.headBranch : merge.baseBranch),
      detail: conflict[version] ? undefined : 'Deletes the file',
    }));
    const choice = await this.chooseVersion(items, withoutIcons(plainText(conflict.path)));
    if (choice) await merge.resolveWithVersion(conflict, choice.version);
  }

  /** Takes the result of the merge editor on screen. VS Code asks when it still has conflicts. */
  private async accept(): Promise<void> {
    const { merge } = this;
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const conflict = await this.conflictOf(input);
    if (!merge || !conflict) return;
    if (mergeResult(input)) {
      this.accepting = true;
      try {
        const answer = await vscode.commands.executeCommand<{ successful: boolean } | undefined>('mergeEditor.acceptMerge');
        if (!answer?.successful) return;
      } finally {
        this.accepting = false;
      }
    } else {
      await vscode.window.activeTextEditor?.document.save();
    }
    await this.resolve(merge, conflict);
    const next = merge.conflicts.find(({ resolution, kind }) => resolution === undefined && kind === 'text');
    if (next) await this.open(next);
  }

  private async resolve(merge: Merge, conflict: Conflict): Promise<void> {
    if (markers.test(await readFile(await merge.workingFile(conflict), 'utf8'))) {
      const action = 'Mark as Resolved';
      if ((await ask('This file still has conflict markers. Mark it as resolved?', 'The lines with <<<<<<< and >>>>>>> would be committed.', action)) !== action) return;
    }
    await merge.resolveWithFile(conflict);
  }

  /** The conflict that a tab resolves. */
  private async conflictOf(input: unknown): Promise<Conflict | undefined> {
    const uri = mergeResult(input) ?? (input instanceof vscode.TabInputText ? input.uri : undefined);
    if (!this.merge || uri?.scheme !== 'file' || !uri.path.includes('/merge/files/')) return undefined;
    for (const conflict of this.merge.conflicts) {
      if (conflict.kind === 'text' && vscode.Uri.file(await this.merge.workingFile(conflict)).toString() === uri.toString()) return conflict;
    }
    return undefined;
  }

  /** VS Code can finish a merge by itself, without telling which file is resolved. */
  private async closed({ input }: vscode.Tab): Promise<void> {
    const file = mergeResult(input);
    if (this.accepting || !file) return;
    const conflict = await this.conflictOf(input);
    const { merge } = this;
    // Until it is saved, the file keeps the markers of git.
    if (!merge || !conflict || conflict.resolution !== undefined || markers.test(await readFile(file.fsPath, 'utf8'))) return;
    const action = 'Mark as Resolved';
    if ((await notify.info(`Is ${plainText(conflict.path)} resolved?`, action)) === action && this.merge === merge) {
      await this.alone(() => this.resolve(merge, conflict));
    }
  }

  private async reopen(conflict: Conflict): Promise<void> {
    await this.merge?.reopen(conflict);
    await this.open(conflict);
  }

  private async push(): Promise<void> {
    const { merge } = this;
    if (!merge || merge.left > 0) return;
    const { pullRequest } = this.session;
    const { head } = await this.latest();
    if (!(await this.confirmPush({ ...head, number: pullRequest.number, author: pullRequest.author, baseBranch: merge.baseBranch, files: merge.conflicts.length }))) return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Pushing the merge' }, async () => {
      // The question may have been open for a while.
      await this.latest();
      const commit = await merge.commit();
      const { fetchUrl, fetchEnv } = await this.environment.fetchSource(head);
      await merge.push(commit, fetchUrl, fetchEnv).catch((error: unknown) => {
        if (/fetch first|non-fast-forward/.test(String(error))) throw new MergeError('The branch has new commits, so nothing was pushed. Update the review and resolve the conflicts again.');
        throw error;
      });
      await this.discard();
      // GitHub takes a moment to notice.
      for (let attempt = 0; attempt < 10; attempt++) {
        if ((await this.client.getMergeInfo(pullRequest).catch(() => undefined))?.headSha === commit) break;
        await new Promise((done) => setTimeout(done, 1500));
      }
    });
    void notify.info(`The conflicts of pull request #${pullRequest.number} are resolved.`);
    // Refreshes the overview too.
    if (!(await this.updates.update())) this.refreshOverview();
  }

  private refreshOverview(): void {
    void this.overview.refresh();
  }

  private async sessionChanged(): Promise<void> {
    if (!this.merge || this.merge.headSha === this.session.pullRequest.headSha) return;
    const lost = this.notPushed;
    await this.discard();
    this.show();
    if (lost > 0) void notify.warn('The conflicts you had resolved belonged to the previous version of the pull request. Resolve them again if they are still there.');
  }

  private async discard(): Promise<void> {
    const { merge } = this;
    if (!merge) return;
    const folder = vscode.Uri.joinPath(vscode.Uri.file(this.session.root), 'merge', '/').toString();
    this.merge = undefined;
    await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs)
      .filter(({ input }) => (mergeResult(input) ?? (input instanceof vscode.TabInputText ? input.uri : undefined))?.toString().startsWith(folder)), true);
    await Merge.discard(this.session.root);
  }

  private async readVersion({ path }: vscode.Uri): Promise<string> {
    const oid = path.split('/')[1];
    for (const conflict of this.merge?.conflicts ?? []) {
      for (const version of ['ancestor', 'head', 'base'] as const) if (conflict[version]?.oid === oid) return this.merge!.read(conflict, version);
    }
    return '';
  }

  private show(): void {
    const { merge } = this.overview.loader;
    const state = this.merge ? 'resolving' : merge?.status !== 'conflicts' ? undefined : merge.canPush ? 'found' : 'readOnly';
    void vscode.commands.executeCommand('setContext', 'prNavigator.conflictState', state);
    if (this.tree) this.tree.description = this.merge ? `${this.notPushed}/${this.merge.conflicts.length} resolved` : undefined;
    this.changed.fire();
  }
}

/** The file that a merge editor writes. Its kind of tab is not part of the official API yet. */
function mergeResult(input: unknown): vscode.Uri | undefined {
  const { input1, input2, result } = (input ?? {}) as Record<string, unknown>;
  return input1 instanceof vscode.Uri && input2 instanceof vscode.Uri && result instanceof vscode.Uri ? result : undefined;
}

async function askToPush({ owner, repo, branch, number, author, baseBranch, files }: {
  owner: string; repo: string; branch: string; number: number; author: string; baseBranch: string; files: number;
}): Promise<boolean> {
  const action = 'Commit and Push';
  return (await ask(`Push the merge to ${owner}/${repo}, branch ${branch}?`,
    `This adds a commit that merges ${baseBranch} into the branch of pull request #${number}, by @${author}, with the ${files === 1 ? 'file' : `${files} files`} you resolved. ` +
      'Everyone with access sees it right away. No existing commit is changed.', action)) === action;
}
