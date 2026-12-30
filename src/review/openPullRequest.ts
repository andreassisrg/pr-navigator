import * as vscode from 'vscode';
import type { Environment } from '../environment';
import type { OpenRepositories } from '../git/openRepositories';
import type { LocalRepository } from '../git/repositories';
import type { GitHubClient } from '../github/client';
import type { ReviewSession, SessionStore } from './session';
import type { Windows } from './windows';

export type RepositoryChoice = Partial<LocalRepository>;

export async function openPullRequest(
  environment: Environment, client: GitHubClient, store: SessionStore, windows: Windows, open: OpenRepositories,
  requestedNumber?: number, requestedRepository?: RepositoryChoice,
): Promise<ReviewSession | undefined> {
  const repository = await chooseRepository(open, requestedRepository);
  if (!repository) return undefined;
  const number = requestedNumber ?? (await askForNumber(repository));
  if (number === undefined) return undefined;

  const session = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Preparing pull request #${number}`, cancellable: true },
    async (_progress, cancellation) => {
      const controller = new AbortController();
      cancellation.onCancellationRequested(() => controller.abort());
      try {
        const pullRequest = await client.getPullRequest(repository, number);
        const source = await environment.fetchSource(repository);
        return await store.prepare({ clonePath: repository.clonePath, pullRequest, ...source, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) return undefined;
        throw error;
      }
    },
  );
  if (session) await windows.enter(session);
  return session;
}

async function chooseRepository(open: OpenRepositories, requested?: RepositoryChoice): Promise<LocalRepository | undefined> {
  const repositories = await open.find();
  if (repositories.length === 0) {
    throw new Error('Open a clone of a GitHub repository, or right-click one in the explorer to open it in PR Navigator, then try again.');
  }
  if (requested) {
    const match = repositories.find(({ owner, repo, clonePath }) =>
      owner === requested.owner && repo === requested.repo && clonePath === requested.clonePath);
    if (!match) throw new Error('This repository is no longer open in this window. Refresh the list and try again.');
    return match;
  }
  if (repositories.length === 1) return repositories[0];
  const picked = await vscode.window.showQuickPick(
    repositories.map((repository) => ({ label: `${repository.owner}/${repository.repo}`, description: repository.clonePath, repository })),
    { title: 'Repository of the pull request' },
  );
  return picked?.repository;
}

async function askForNumber({ owner, repo }: LocalRepository): Promise<number | undefined> {
  const value = await vscode.window.showInputBox({
    title: `Review a pull request in ${owner}/${repo}`,
    prompt: 'Pull request number',
    validateInput: (text) => (/^#?[1-9]\d{0,9}$/.test(text.trim()) ? undefined : 'Enter a number, such as 123'),
  });
  return value === undefined ? undefined : Number(value.trim().replace('#', ''));
}
