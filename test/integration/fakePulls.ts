import type { IncomingMessage, ServerResponse } from 'node:http';

/** Answers about merging and viewed files the way GitHub does. `/pulls/test/<state>` changes the merge state. */
export class FakePulls {
  private readonly viewed = new Set(['huge.txt']);
  private state = 'DIRTY';
  private refuse = false;

  constructor(private readonly home: { owner: string; repo: string; branch: string }, private readonly headSha: () => string) {}

  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const mode = /\/pulls\/test\/(\w+)$/.exec(request.url ?? '')?.[1];
    if (mode === 'refuse') this.refuse = true;
    else if (mode) this.state = mode;
    if (request.method === 'GET') return void response.end(JSON.stringify({ viewed: [...this.viewed] }));
    let text = '';
    for await (const chunk of request) text += String(chunk);
    const { query, variables } = JSON.parse(text) as { query: string; variables: { input?: { path: string } } };
    const operation = /^(?:query|mutation) (\w+)/.exec(query)?.[1];
    const path = variables.input?.path ?? '';
    if (operation === 'MarkViewed' && this.refuse) return void response.writeHead(502).end();
    if (operation === 'MarkViewed') this.viewed.add(path);
    if (operation === 'UnmarkViewed') this.viewed.delete(path);
    response.end(JSON.stringify(this.answer(operation)));
  }

  private answer(operation: string | undefined): object {
    const headRefOid = this.headSha();
    switch (operation) {
      case 'Merge': return this.pull({
        state: 'OPEN', isDraft: this.home.repo === 'gallery', mergeable: this.state === 'DIRTY' ? 'CONFLICTING' : 'MERGEABLE', mergeStateStatus: this.state,
        reviewDecision: null, baseRefName: 'main', headRefName: this.home.branch, headRefOid, viewerCanEditFiles: true,
        headRepository: { name: this.home.repo, owner: { login: this.home.owner } },
      });
      case 'Viewed': return this.pull({
        id: 'pull', headRefOid,
        files: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [...this.viewed].map((path) => ({ path, viewerViewedState: 'VIEWED' })) },
      });
      case 'MarkViewed': case 'UnmarkViewed': return { data: { result: { pullRequest: { headRefOid } } } };
      default: return { errors: [{ type: 'NOT_FOUND' }] };
    }
  }

  private pull(pullRequest: object): object {
    return { data: { repository: { pullRequest } } };
  }
}
