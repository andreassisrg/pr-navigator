import type { GitHubClient } from '../github/client';
import type { ViewedFiles } from '../github/merge';
import type { ReviewSession } from '../review/session';

type Client = Pick<GitHubClient, 'getViewedFiles' | 'setViewed'>;

/** The files this account marked as viewed on GitHub, which forgets a mark when the file changes. */
export class Viewed {
  private known: ViewedFiles | undefined;
  /** One change at a time, so that the last click wins. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly session: ReviewSession, private readonly client: Client) {}

  has(path: string): boolean {
    return this.known?.paths.has(path) ?? false;
  }

  /** Shows nothing as viewed until loaded again. */
  forget(): void {
    this.known = undefined;
  }

  async load(): Promise<void> {
    this.known = await this.client.getViewedFiles(this.session.pullRequest);
  }

  set(path: string, viewed: boolean): Promise<void> {
    const change = this.queue.then(() => this.change(path, viewed));
    this.queue = change.catch(() => undefined);
    return change;
  }

  private async change(path: string, viewed: boolean): Promise<void> {
    const { headSha } = this.session.pullRequest;
    if (this.known?.headSha !== headSha) await this.load();
    const { known } = this;
    // GitHub marks the latest version, which is not the one on screen.
    if (!known || known.headSha !== headSha) throw new NewCommitsError();
    const marked = await this.client.setViewed(known.pullRequestId, path, viewed);
    if (viewed && marked !== undefined && marked !== headSha) {
      this.known = undefined;
      await this.client.setViewed(known.pullRequestId, path, false);
      throw new NewCommitsError();
    }
    if (viewed) known.paths.add(path);
    else known.paths.delete(path);
  }
}

class NewCommitsError extends Error {
  constructor() {
    super('This pull request has new commits. Update the review before marking files as viewed.');
  }
}
