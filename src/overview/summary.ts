import { overallState, type Check, type CheckState } from '../github/checks';
import type { PullRequestState } from '../github/client';
import type { MergeInfo, MergeStatus } from '../github/merge';

export const stateLabels: Record<PullRequestState, string> = { open: 'Open', draft: 'Draft', closed: 'Closed', merged: 'Merged' };

const mergeTexts: Record<Exclude<MergeStatus, 'merged' | 'closed'>, { icon: string; label: string; detail: string }> = {
  ready: { icon: 'pass', label: 'Ready to merge', detail: 'Nothing blocks merging it' },
  conflicts: { icon: 'git-merge', label: 'Conflicts', detail: 'It has conflicts with its base branch' },
  blocked: { icon: 'circle-slash', label: 'Merge blocked', detail: 'A rule of the repository blocks merging it' },
  behind: { icon: 'arrow-down', label: 'Behind base', detail: 'Its branch is out of date with the base branch' },
  unstable: { icon: 'warning', label: 'Mergeable', detail: 'It can be merged, but some checks did not pass' },
  draft: { icon: 'git-pull-request-draft', label: 'Not ready', detail: 'A draft cannot be merged' },
  checking: { icon: 'sync', label: 'Checking merge', detail: 'GitHub is still checking whether it can be merged' },
};

/** Nothing once the pull request ended, because its state says it all. */
export function describeMerge(merge: MergeInfo | undefined): { icon: string; label: string; detail: string } | undefined {
  if (!merge || merge.status === 'merged' || merge.status === 'closed') return undefined;
  const text = mergeTexts[merge.status];
  if (merge.status !== 'blocked' || !merge.review) return text;
  return merge.review === 'required'
    ? { ...text, label: 'Review required', detail: 'It needs an approving review before it can be merged' }
    : { ...text, label: 'Changes requested', detail: 'A reviewer requested changes before it can be merged' };
}

const checkIcons: Record<CheckState | 'none', string> = {
  failure: 'error', pending: 'clock', success: 'pass', neutral: 'circle-slash', none: 'circle-slash',
};

export const checkIcon = (state: CheckState | 'none') => checkIcons[state];

/** The short form for the status bar: what failed, else what runs, else how many passed. */
export function describeChecks(checks: readonly Check[]): { icon: string; label: string; detail: string } | undefined {
  if (checks.length === 0) return undefined;
  const count = (state: CheckState) => checks.filter((check) => check.state === state).length;
  const parts = ([['failure', 'failed'], ['pending', 'pending'], ['neutral', 'neutral'], ['success', 'passed']] as const)
    .filter(([state]) => count(state) > 0).map(([state, label]) => `${count(state)} ${label}`);
  const [label = ''] = parts;
  const overall = overallState(checks);
  return { icon: checkIcon(overall), label: overall === 'success' ? `${count('success')} passed` : label, detail: parts.join(', ') };
}
