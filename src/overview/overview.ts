import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { Environment } from '../environment';
import { overallState, type Check } from '../github/checks';
import { GitHubClient, GitHubError } from '../github/client';
import { notify } from '../notify';
import type { ReviewSession } from '../review/session';
import { describeError, plainText, withoutIcons } from '../treeMessages';
import { openLinkCommandFor } from './links';
import { OverviewLoader } from './loader';
import { pullRequestPage } from './page';
import { checkIcon, describeChecks, describeMerge, stateLabels } from './summary';

const showCommand = 'prNavigator.showPullRequest';
const refreshCommand = 'prNavigator.refreshOverview';
const checksCommand = 'prNavigator.showChecks';

interface CheckItem extends vscode.QuickPickItem { check: Check }

/** What GitHub says about the pull request under review: in short in the status bar, and in full in a page. */
export class Overview {
  readonly loader: OverviewLoader;
  panel?: vscode.WebviewPanel;
  /** Replaced in tests, which cannot click. */
  choose: (items: CheckItem[]) => Thenable<CheckItem | undefined> = (items) =>
    vscode.window.showQuickPick(items, { title: 'Checks', placeHolder: 'Choose one to open it on the web', matchOnDescription: true });
  private readonly changed = new vscode.EventEmitter<void>();
  /** GitHub answered, or could not be asked. */
  readonly onDidChange = this.changed.event;
  readonly status = {
    pullRequest: item('pullRequest', 'Pull Request', 64, showCommand),
    merge: item('merge', 'Merge Status', 63, showCommand),
    checks: item('checks', 'Checks', 62, checksCommand),
  };
  private shownPage = '';

  constructor(private readonly session: ReviewSession, private readonly environment: Environment, private readonly log: vscode.LogOutputChannel) {
    const { pullRequest } = session;
    const client = new GitHubClient(async () => {
      const token = await environment.findToken();
      if (!token) throw new GitHubError('unauthorized');
      return token;
    }, environment.apiUrl);
    this.loader = new OverviewLoader({
      details: () => client.getPullRequestDetails(pullRequest, pullRequest.number),
      checks: () => client.getChecks(pullRequest, pullRequest.headSha),
      merge: () => client.getMergeInfo(pullRequest),
    }, () => this.show());
  }

  register(): vscode.Disposable {
    this.showStatus();
    this.loader.setVisible(vscode.window.state.focused);
    return vscode.Disposable.from(
      this.changed,
      ...Object.values(this.status),
      vscode.window.onDidChangeWindowState(({ focused }) => this.loader.setVisible(focused)),
      vscode.commands.registerCommand(refreshCommand, () => this.refresh()),
      vscode.commands.registerCommand(showCommand, () => this.open()),
      vscode.commands.registerCommand(checksCommand, () => this.pickCheck()),
      vscode.commands.registerCommand('prNavigator.signIn', () => this.signIn()),
      this.environment.onDidChangeSession(() => {
        // Without a problem to solve, a session of another extension changes nothing here.
        if (this.loader.error !== undefined) void this.refresh();
      }),
      { dispose: () => { this.loader.dispose(); this.panel?.dispose(); } },
    );
  }

  refresh(): Thenable<void> {
    return vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Refreshing the pull request' }, () => this.loader.refresh());
  }

  /** Shows the page, or what keeps it from being shown. */
  async open(): Promise<void> {
    if (this.loader.error !== undefined || !this.loader.details) await this.loader.refresh();
    const { error, details } = this.loader;
    if (error !== undefined) void this.explain(error);
    if (!details) return;
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel('prNavigator.pullRequest', `Pull Request #${this.session.pullRequest.number}`,
        vscode.ViewColumn.Active, { enableScripts: false, enableForms: false, enableCommandUris: false, localResourceRoots: [], enableFindWidget: true });
      this.panel.onDidDispose(() => { this.panel = undefined; });
      this.shownPage = '';
    }
    this.renderPage();
    this.panel.reveal();
  }

  private async explain(error: unknown): Promise<void> {
    const signIn = 'Sign In';
    const tryAgain = 'Try Again';
    const expired = error instanceof GitHubError && (error.kind === 'unauthorized' || error.kind === 'sso');
    const choice = await notify.warn(describeError(error), ...(expired ? [signIn] : []), tryAgain);
    if (choice === signIn) await this.signIn();
    else if (choice === tryAgain) await this.open();
  }

  private async pickCheck(): Promise<void> {
    const items = (this.loader.checks ?? []).map((check): CheckItem => ({
      label: `$(${checkIcon(check.state)}) ${withoutIcons(plainText(check.name))}`, description: withoutIcons(plainText(check.detail)), check,
    }));
    if (items.length === 0) return;
    const command = openLinkCommandFor((await this.choose(items))?.check.url);
    if (command) await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []) as unknown[]);
  }

  private get title(): string {
    return plainText(this.loader.details?.title ?? this.session.pullRequest.title);
  }

  private show(): void {
    if (this.loader.error !== undefined) this.log.warn(`Loading the pull request: ${describeError(this.loader.error)}`);
    this.showStatus();
    this.renderPage();
    this.changed.fire();
  }

  // Tooltips stay plain strings, and nothing else from GitHub reaches the labels: a name could contain an icon.
  private showStatus(): void {
    const { details, checks = [], merge, error } = this.loader;
    const { number } = this.session.pullRequest;
    const { status } = this;
    status.pullRequest.text = `$(${error === undefined ? 'git-pull-request' : 'warning'}) #${number}${details ? ` ${stateLabels[details.state]}` : ''}`;
    status.pullRequest.tooltip = [`#${number} ${this.title}`, error === undefined ? 'Show the pull request' : describeError(error)].join('\n');
    status.pullRequest.backgroundColor = error === undefined ? undefined : new vscode.ThemeColor('statusBarItem.warningBackground');
    fill(status.merge, describeMerge(merge));
    fill(status.checks, describeChecks(checks));
    status.pullRequest.show();
  }

  private renderPage(): void {
    const { details, checks = [], merge } = this.loader;
    if (!this.panel || !details) return;
    const { number, url } = this.session.pullRequest;
    const page = {
      title: `#${number} ${this.title}`, url, state: details.state, author: plainText(details.author), base: plainText(details.base), head: plainText(details.head),
      merge: describeMerge(merge)?.detail, checks, checksState: overallState(checks), descriptionHtml: details.descriptionHtml,
    };
    const content = JSON.stringify(page);
    if (content === this.shownPage) return; // Setting the same page again would lose the reader's place.
    this.shownPage = content;
    this.panel.webview.html = pullRequestPage(page, randomBytes(16).toString('hex'));
  }

  private async signIn(): Promise<void> {
    try {
      await this.environment.signIn();
    } catch (error) {
      this.log.info(`Sign in was not completed: ${describeError(error)}`);
      return;
    }
    await this.refresh();
  }
}

function item(id: string, name: string, priority: number, command: string): vscode.StatusBarItem {
  const created = vscode.window.createStatusBarItem(`prNavigator.${id}`, vscode.StatusBarAlignment.Left, priority);
  created.name = name;
  created.command = command;
  return created;
}

function fill(target: vscode.StatusBarItem, content: { icon: string; label: string; detail: string } | undefined): void {
  if (!content) return target.hide();
  target.text = `$(${content.icon}) ${content.label}`;
  target.tooltip = content.detail;
  target.show();
}
