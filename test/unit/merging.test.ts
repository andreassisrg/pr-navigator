import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../../src/github/client';
import { toMergeInfo, type MergeResponse } from '../../src/github/merge';
import { describeMerge } from '../../src/overview/summary';
import { Viewed } from '../../src/overview/viewed';
import type { ReviewSession } from '../../src/review/session';

const pull = (extra: object = {}): MergeResponse => ({
  repository: {
    pullRequest: {
      state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, baseRefName: 'main', headRefName: 'feature',
      headRefOid: 'a', viewerCanEditFiles: true, headRepository: { name: 'demo', owner: { login: 'octo' } }, ...extra,
    },
  },
});

describe('the merge status', () => {
  it.each([
    [{}, 'ready', 'Ready to merge'],
    [{ mergeStateStatus: 'DIRTY', mergeable: 'CONFLICTING' }, 'conflicts', 'Conflicts'],
    [{ isDraft: true, mergeable: 'CONFLICTING', mergeStateStatus: 'DRAFT' }, 'conflicts', 'Conflicts'],
    [{ isDraft: true, mergeStateStatus: 'BLOCKED' }, 'draft', 'Not ready'],
    [{ mergeStateStatus: 'BLOCKED' }, 'blocked', 'Merge blocked'],
    [{ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, 'blocked', 'Review required'],
    [{ mergeStateStatus: 'BLOCKED', reviewDecision: 'CHANGES_REQUESTED' }, 'blocked', 'Changes requested'],
    [{ mergeStateStatus: 'BEHIND' }, 'behind', 'Behind base'],
    [{ mergeStateStatus: 'UNSTABLE' }, 'unstable', 'Mergeable'],
    [{ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }, 'checking', 'Checking merge'],
    [{ state: 'MERGED', mergeStateStatus: 'UNKNOWN' }, 'merged', undefined],
    [{ state: 'CLOSED', mergeStateStatus: 'DIRTY' }, 'closed', undefined],
  ])('reads %j as %s', (extra, status, label) => {
    const info = toMergeInfo(pull(extra));
    expect(info.status).toBe(status);
    expect(describeMerge(info)?.label).toBe(label);
  });

  it('cannot push to a fork that was deleted', () => {
    expect(toMergeInfo(pull({ headRepository: null }))).toMatchObject({ canPush: false, head: undefined });
  });
});

describe('viewed files', () => {
  const session = { pullRequest: { owner: 'octo', repo: 'demo', number: 7, headSha: 'a' } } as ReviewSession;
  const github = (headSha: string, marked = headSha) => {
    const calls: [string, boolean][] = [];
    const client = {
      getViewedFiles: () => Promise.resolve({ pullRequestId: 'pull', headSha, paths: new Set(['old.ts']) }),
      setViewed: (_id: string, path: string, viewed: boolean) => { calls.push([path, viewed]); return Promise.resolve(marked); },
    };
    return { calls, viewed: new Viewed(session, client) };
  };

  it('reads every page', async () => {
    const pages: Record<string, object> = {
      first: { pageInfo: { hasNextPage: true, endCursor: 'second' }, nodes: [{ path: 'a.ts', viewerViewedState: 'VIEWED' }, { path: 'b.ts', viewerViewedState: 'DISMISSED' }] },
      second: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ path: 'c.ts', viewerViewedState: 'VIEWED' }] },
    };
    const fetcher = ((_url: string, init: RequestInit) => {
      const { variables } = JSON.parse(init.body as string) as { variables: { after: string | null } };
      return Promise.resolve(Response.json({ data: { repository: { pullRequest: { id: 'pull', headRefOid: 'a', files: pages[variables.after ?? 'first'] } } } }));
    }) as typeof fetch;
    const found = await new GitHubClient(() => Promise.resolve('t'), undefined, fetcher).getViewedFiles(session.pullRequest);
    expect([...found.paths]).toEqual(['a.ts', 'c.ts']);
  });

  it('marks and unmarks in the order of the clicks', async () => {
    const { viewed, calls } = github('a');
    await Promise.all([viewed.set('x.ts', true), viewed.set('x.ts', false), viewed.set('y.ts', true)]);
    expect(calls).toEqual([['x.ts', true], ['x.ts', false], ['y.ts', true]]);
    expect([viewed.has('x.ts'), viewed.has('y.ts'), viewed.has('old.ts')]).toEqual([false, true, true]);
  });

  it('never marks a version that is not on screen', async () => {
    const older = github('b');
    await expect(older.viewed.set('x.ts', true)).rejects.toThrow('new commits');
    expect(older.calls).toEqual([]);
    const pushedMeanwhile = github('a', 'b');
    await expect(pushedMeanwhile.viewed.set('x.ts', true)).rejects.toThrow('new commits');
    expect(pushedMeanwhile.calls).toEqual([['x.ts', true], ['x.ts', false]]);
    expect(pushedMeanwhile.viewed.has('x.ts')).toBe(false);
  });
});
