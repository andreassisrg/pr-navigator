import * as vscode from 'vscode';
import { notify } from '../notify';
import type { Environment } from '../environment';
import { openFolders, type OpenRepositories } from '../git/openRepositories';
import { searchDepth, type LocalRepository } from '../git/repositories';
import { GitHubClient, GitHubError, type PullRequestGroup, type PullRequestSummary } from '../github/client';
import { describeError as describe, errorMessages, messageItem, plainText, type MessageNode } from '../treeMessages';
import { PullRequestLoader, repositoryKey } from './loader';

export type ListNode =
  | { kind: 'repository'; repository: LocalRepository }
  | { kind: 'group'; repository: LocalRepository; group: PullRequestGroup; pullRequests: PullRequestSummary[] }
  | { kind: 'pullRequest'; repository: LocalRepository; group: PullRequestGroup; pullRequest: PullRequestSummary }
  | MessageNode;

type ListState = 'signedOut' | 'noRepository' | 'severalRepositories' | 'ready';

const groupLabels: Record<PullRequestGroup, { title: string; empty: string }> = {
  review: { title: 'Waiting for My Review', empty: 'No pull requests are waiting for your review' },
  mine: { title: 'Created by Me', empty: 'You have no open pull requests here' },
  all: { title: 'All Open', empty: 'This repository has no open pull requests' },
};

export class PullRequestList implements vscode.TreeDataProvider<ListNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  state?: ListState;
  view?: vscode.TreeView<ListNode>;
  private token?: string;
  private readonly loader: PullRequestLoader;

  constructor(
    private readonly environment: Environment, private readonly repositories: OpenRepositories, private readonly log: vscode.LogOutputChannel,
  ) {
    const client = new GitHubClient(async () => {
      const token = await environment.findToken();
      if (!token) throw new GitHubError('unauthorized');
      return token;
    }, environment.apiUrl);
    this.loader = new PullRequestLoader(async (repository) => {
      try {
        return await client.listPullRequests(repository);
      } catch (error) {
        log.warn(`Listing ${repository.owner}/${repository.repo}: ${describe(error)}`);
        throw error;
      }
    });
  }

  refresh(): void {
    this.loader.refresh();
    this.changed.fire();
  }

  /** Shows the pull requests of a repository inside of the open folder. */
  async openRepository(folder: string): Promise<void> {
    const repository = await this.repositories.choose(folder);
    this.refresh();
    await vscode.commands.executeCommand('prNavigator.pullRequests.focus');
    const roots = await this.roots();
    const node = roots.find((root) => root.kind === 'repository' && repositoryKey(root.repository) === repositoryKey(repository));
    if (node) await this.view?.reveal(node, { expand: true });
  }

  /** Tells the menu of the explorer which folders are repositories. */
  async findFolders(): Promise<void> {
    const paths = (await this.repositories.folders()).flatMap((folder) => [folder, vscode.Uri.file(folder).path]);
    await vscode.commands.executeCommand('setContext', 'prNavigator.repositoryFolders', paths);
    if (this.state === 'noRepository' || this.state === 'severalRepositories') this.changed.fire();
  }

  async signIn(): Promise<void> {
    try {
      await this.environment.signIn();
    } catch (error) {
      const reason = describe(error);
      this.log.info(`Sign in was not completed: ${reason}`);
      const declined = /did not consent|cancel/i.test(reason);
      if (!declined) void notify.error(`Could not sign in to GitHub: ${reason}`);
      return;
    }
    this.refresh();
  }

  /** Other extensions also change GitHub sessions, so only a different token matters. */
  async sessionChanged(): Promise<void> {
    if ((await this.environment.findToken()) !== this.token) this.changed.fire();
  }

  async getChildren(node?: ListNode): Promise<ListNode[]> {
    if (!node) return this.roots();
    if (node.kind === 'repository') return this.contents(node.repository);
    if (node.kind !== 'group') return [];
    const { repository, group, pullRequests } = node;
    if (pullRequests.length === 0) return [{ kind: 'message', label: groupLabels[group].empty }];
    return pullRequests.map((pullRequest) => ({ kind: 'pullRequest', repository, group, pullRequest }));
  }

  /** Needed to reveal nodes, which happens only to the ones at the top. */
  getParent(): undefined {
    return undefined;
  }

  // Labels, descriptions and tooltips stay plain strings: titles and names are untrusted.
  getTreeItem(node: ListNode): vscode.TreeItem {
    const { Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
    if (node.kind === 'message') {
      return messageItem(node);
    }
    const key = repositoryKey(node.repository);
    if (node.kind === 'repository') {
      const { owner, repo, clonePath } = node.repository;
      const item = new vscode.TreeItem(`${owner}/${repo}`, Collapsed);
      item.id = key;
      item.description = clonePath;
      item.tooltip = clonePath;
      item.iconPath = new vscode.ThemeIcon('repo');
      return item;
    }
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(groupLabels[node.group].title, node.group === 'all' ? Collapsed : Expanded);
      item.id = `${key}\n${node.group}`;
      item.description = String(node.pullRequests.length);
      return item;
    }
    const { number, title, author, draft } = node.pullRequest;
    const item = new vscode.TreeItem(plainText(`#${number} ${title}`));
    item.id = `${key}\n${node.group}\n${number}`;
    item.description = draft ? `Draft · ${author}` : author;
    item.tooltip = plainText(`#${number} ${title}`) + `\n${draft ? 'Draft by' : 'By'} ${author}`;
    item.iconPath = new vscode.ThemeIcon(draft ? 'git-pull-request-draft' : 'git-pull-request');
    item.command = { command: 'prNavigator.openPullRequest', title: 'Open for Review', arguments: [number, node.repository] };
    return item;
  }

  private async roots(): Promise<ListNode[]> {
    const [repositories, token] = await Promise.all([this.repositories.find(), this.environment.findToken()]);
    if (token !== this.token) this.loader.clear();
    this.token = token;
    if (repositories.length > 0) this.state = token ? 'ready' : 'signedOut';
    else this.state = await this.hasInnerRepositories() ? 'severalRepositories' : 'noRepository';
    await vscode.commands.executeCommand('setContext', 'prNavigator.listState', this.state);
    const [first, ...others] = repositories;
    // Otherwise nothing would tell which of the repositories in the folder this is. VS Code hides descriptions while
    // this is the only view.
    if (this.view) this.view.title = first && others.length === 0 && this.repositories.chosen ? first.repo : 'Pull Requests';
    if (!first || !token) return [];
    return others.length > 0 ? repositories.map((repository) => ({ kind: 'repository', repository })) : this.contents(first);
  }

  private async hasInnerRepositories(): Promise<boolean> {
    const open = openFolders();
    return (await this.repositories.folders()).some((folder) => !open.includes(folder));
  }

  private async contents(repository: LocalRepository): Promise<ListNode[]> {
    const { groups, error } = await this.loader.get(repository);
    const nodes: ListNode[] = error === undefined ? [] : errorMessages(error, 'Could not load pull requests', 'prNavigator.refreshPullRequests');
    if (groups) {
      for (const group of ['review', 'mine', 'all'] as const) nodes.push({ kind: 'group', repository, group, pullRequests: groups[group] });
    }
    return nodes;
  }
}

export function registerPullRequestList(
  environment: Environment, repositories: OpenRepositories, log: vscode.LogOutputChannel, report: (error: unknown) => void,
): { list: PullRequestList; disposable: vscode.Disposable } {
  const list = new PullRequestList(environment, repositories, log);
  const view = vscode.window.createTreeView('prNavigator.pullRequests', { treeDataProvider: list });
  list.view = view;
  const findFolders = () => void list.findFolders().catch(report);
  let timer: NodeJS.Timeout | undefined;
  // VS Code may miss the .git of a new folder, which appears before it starts to watch that folder. So any change
  // near the top counts, and the search waits a moment for git.
  const followFolders = (uri: vscode.Uri) => {
    if (vscode.workspace.asRelativePath(uri, false).split('/').length > searchDepth + 1) return;
    clearTimeout(timer);
    timer = setTimeout(findFolders, 500);
  };
  const files = vscode.workspace.createFileSystemWatcher('**', false, true, false);
  const disposable = vscode.Disposable.from(
    view,
    files,
    files.onDidCreate(followFolders),
    files.onDidDelete(followFolders),
    { dispose: () => clearTimeout(timer) },
    vscode.commands.registerCommand('prNavigator.openRepository', async (folder?: vscode.Uri) => {
      if (folder) await list.openRepository(folder.fsPath).catch(report);
    }),
    vscode.commands.registerCommand('prNavigator.refreshPullRequests', () => {
      list.refresh();
      findFolders();
    }),
    vscode.commands.registerCommand('prNavigator.signIn', () => list.signIn()),
    environment.onDidChangeSession(() => void list.sessionChanged()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      list.refresh();
      findFolders();
    }),
  );
  findFolders();
  return { list, disposable };
}
