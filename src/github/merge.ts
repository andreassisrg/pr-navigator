/** What GitHub says about merging a pull request. `checking` until it has worked it out. */
export type MergeStatus = 'ready' | 'conflicts' | 'blocked' | 'behind' | 'unstable' | 'draft' | 'checking' | 'merged' | 'closed';

export interface BranchHome {
  owner: string;
  repo: string;
  branch: string;
}

export interface MergeInfo {
  status: MergeStatus;
  /** What still blocks it, when that is a review. */
  review?: 'required' | 'changesRequested';
  baseBranch: string;
  /** The latest commit of the pull request, which may be newer than the one under review. */
  headSha: string;
  /** Where its branch lives. Unknown when the fork was deleted. */
  head?: BranchHome;
  /** Whether this account may push to that branch. */
  canPush: boolean;
}

export const mergeQuery = `query Merge($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      state isDraft mergeable mergeStateStatus reviewDecision baseRefName headRefName headRefOid viewerCanEditFiles
      headRepository { name owner { login } }
    }
  }
}`;

export interface MergeResponse {
  repository: {
    pullRequest: {
      state: string;
      isDraft: boolean;
      mergeable: string;
      mergeStateStatus: string;
      reviewDecision: string | null;
      baseRefName: string;
      headRefName: string;
      headRefOid: string;
      viewerCanEditFiles: boolean;
      headRepository: { name: string; owner: { login: string } } | null;
    };
  };
}

export function toMergeInfo({ repository: { pullRequest: pull } }: MergeResponse): MergeInfo {
  const { headRepository: home, reviewDecision } = pull;
  return {
    status: statusOf(pull),
    review: reviewDecision === 'REVIEW_REQUIRED' ? 'required' : reviewDecision === 'CHANGES_REQUESTED' ? 'changesRequested' : undefined,
    baseBranch: pull.baseRefName,
    headSha: pull.headRefOid,
    head: home ? { owner: home.owner.login, repo: home.name, branch: pull.headRefName } : undefined,
    canPush: pull.viewerCanEditFiles && home !== null,
  };
}

function statusOf({ state, isDraft, mergeable, mergeStateStatus }: MergeResponse['repository']['pullRequest']): MergeStatus {
  if (state === 'MERGED') return 'merged';
  if (state === 'CLOSED') return 'closed';
  // Conflicts matter in a draft too, and can be resolved there.
  if (mergeable === 'CONFLICTING' || mergeStateStatus === 'DIRTY') return 'conflicts';
  if (isDraft) return 'draft';
  switch (mergeStateStatus) {
    case 'CLEAN': case 'HAS_HOOKS': return 'ready';
    case 'BLOCKED': return 'blocked';
    case 'BEHIND': return 'behind';
    case 'UNSTABLE': return 'unstable';
    default: return 'checking';
  }
}

export const viewedQuery = `query Viewed($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      id headRefOid
      files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } }
    }
  }
}`;

export interface ViewedResponse {
  repository: {
    pullRequest: {
      id: string;
      headRefOid: string;
      files: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { path: string; viewerViewedState: string }[] } | null;
    };
  };
}

/** The files that this account marked as viewed, in the latest version of the pull request. */
export interface ViewedFiles {
  pullRequestId: string;
  headSha: string;
  paths: Set<string>;
}

const mutation = (name: string, field: string, input: string) =>
  `mutation ${name}($input: ${input}!) { result: ${field}(input: $input) { pullRequest { headRefOid } } }`;
export const markViewedMutation = mutation('MarkViewed', 'markFileAsViewed', 'MarkFileAsViewedInput');
export const unmarkViewedMutation = mutation('UnmarkViewed', 'unmarkFileAsViewed', 'UnmarkFileAsViewedInput');
