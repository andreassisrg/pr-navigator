import * as vscode from 'vscode';
import { githubCredentials } from './git/git';
import { findGitHubToken, getGitHubToken, signInAgain } from './github/auth';
import type { RepositoryId } from './github/remote';
import { askAboutTrust, type TrustAnswer } from './review/trust';

/** Where the extension reaches GitHub. Replaced by a local server only in automated tests. */
export interface Environment {
  apiUrl: string;
  getToken(): Promise<string>;
  /** Looks for an existing session without ever prompting. */
  findToken(): Promise<string | undefined>;
  signIn(): Promise<void>;
  onDidChangeSession: vscode.Event<void>;
  fetchSource(repository: RepositoryId): Promise<{ fetchUrl: string; fetchEnv?: Record<string, string> }>;
  /** Opens a folder or workspace, in place of what this window shows unless told otherwise. */
  openWindow(target: vscode.Uri, newWindow?: boolean): Promise<void>;
  closeWindow(): Promise<void>;
  /** Asks whether to open a pull request in a window that VS Code trusts already. */
  confirmTrusted(pullRequest: { number: number; author: string }): Promise<TrustAnswer>;
}

export function createEnvironment(context: vscode.ExtensionContext): Environment {
  const test = process.env['PR_NAVIGATOR_TEST'];
  if (context.extensionMode === vscode.ExtensionMode.Test && test) {
    const { apiUrl, fetchUrl, trust = true } = JSON.parse(test) as { apiUrl: string; fetchUrl: string; trust?: boolean };
    // Starts signed out, so tests can cover both states.
    let signedIn = false;
    const sessionChanged = new vscode.EventEmitter<void>();
    return {
      apiUrl,
      getToken: () => {
        signedIn = true;
        return Promise.resolve('test-token');
      },
      findToken: () => Promise.resolve(signedIn ? 'test-token' : undefined),
      signIn: () => {
        signedIn = true;
        sessionChanged.fire();
        return Promise.resolve();
      },
      onDidChangeSession: sessionChanged.event,
      fetchSource: () => Promise.resolve({ fetchUrl }),
      openWindow: () => Promise.resolve(),
      closeWindow: () => Promise.resolve(),
      confirmTrusted: () => Promise.resolve(trust ? 'open' : 'stay'),
    };
  }
  return {
    apiUrl: 'https://api.github.com',
    getToken: getGitHubToken,
    findToken: findGitHubToken,
    signIn: async () => {
      if (await findGitHubToken()) await signInAgain();
      else await getGitHubToken();
    },
    onDidChangeSession: (listener, thisArg, disposables) =>
      vscode.authentication.onDidChangeSessions(({ provider }) => {
        if (provider.id === 'github') listener.call(thisArg);
      }, undefined, disposables),
    fetchSource: async ({ owner, repo }) => ({
      fetchUrl: `https://github.com/${owner}/${repo}.git`,
      fetchEnv: githubCredentials(await getGitHubToken()),
    }),
    openWindow: async (target, newWindow = false) => {
      await vscode.commands.executeCommand('vscode.openFolder', target, newWindow ? { forceNewWindow: true } : { forceReuseWindow: true });
    },
    closeWindow: async () => {
      await vscode.commands.executeCommand('workbench.action.closeWindow');
    },
    confirmTrusted: askAboutTrust,
  };
}
