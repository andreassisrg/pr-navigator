import * as vscode from 'vscode';
import type { Conflicts } from '../conflicts/conflicts';
import type { Conversation } from '../comments/conversation';
import type { ReviewComments } from '../comments/reviewComments';
import { ask } from '../notify';
import type { SubmitReview } from '../submit/submitReview';
import type { Lease } from './lease';
import type { ReviewSession, SessionStore } from './session';
import type { Windows } from './windows';

/** Leaves the review shown in this window, for good or for later. The files of a finished one are removed once the window shows something else. */
export class FinishReview {
  /** Replaced in tests, which cannot click a modal. */
  confirm = confirmFinish;
  confirmLeaving = confirmLeave;
  private marking: Promise<void> | undefined;

  constructor(
    private readonly session: ReviewSession, private readonly store: SessionStore, private readonly lease: Lease,
    private readonly windows: Windows, private readonly conversation: Conversation, private readonly comments: ReviewComments,
    private readonly submit: SubmitReview, private readonly conflicts: Pick<Conflicts, 'notPushed'>,
  ) {}

  register(): vscode.Disposable {
    return vscode.Disposable.from(
      vscode.commands.registerCommand('prNavigator.finishReview', () => this.finish()),
      vscode.commands.registerCommand('prNavigator.backToProject', () => this.leave()),
    );
  }

  /** Goes back to the project and keeps the review for later. */
  async leave(): Promise<boolean> {
    // What is on GitHub or on disk stays. Only text that was typed and not sent would be gone.
    const detail = describeLosses(this.comments.countNotSent(), 0, this.submit.hasUnsavedSummary);
    if (detail && !(await this.confirmLeaving(this.session.pullRequest.number, detail))) return false;
    await this.windows.leave(this.session);
    return true;
  }

  async finish(): Promise<boolean> {
    const detail = describeLosses(this.comments.countNotSent(), this.conversation.pending?.draftCount ?? 0, this.submit.hasUnsavedSummary, this.conflicts.notPushed);
    if (detail && !(await this.confirm(this.session.pullRequest.number, detail))) return false;
    await this.store.finish(this.session);
    // The user can still stay, when VS Code asks before leaving. The review then goes on.
    const timer = setTimeout(() => { this.marking = this.store.keep(this.session); }, 60_000);
    timer.unref();
    await this.windows.leave(this.session);
    return true;
  }

  /** Called when the window closes, with little time left. Other windows continue what this one cannot complete. */
  async closed(): Promise<void> {
    await this.marking;
    await this.lease.release();
    await this.store.sweep();
  }
}

/** What the user should know before a review is removed, or nothing. */
export function describeLosses(notSent: number, drafts: number, summary = false, resolved = 0): string | undefined {
  const parts: string[] = [];
  if (notSent > 0) parts.push(`${notSent === 1 ? 'One comment was' : `${notSent} comments were`} not sent and will be lost.`);
  if (summary) parts.push('The summary you wrote was not submitted and will be lost.');
  if (resolved > 0) parts.push('The conflicts you resolved were not pushed and will be lost.');
  if (drafts > 0) {
    parts.push(`Your review on GitHub was not submitted. ${drafts === 1 ? 'Its pending comment stays' : `Its ${drafts} pending comments stay`} there, ` +
      'and you can continue when you open this pull request again.');
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

async function confirmLeave(number: number, detail: string): Promise<boolean> {
  const leave = 'Leave Anyway';
  return (await ask(`Go back to the project and leave pull request #${number} for later?`, detail, leave)) === leave;
}

export async function confirmFinish(number: number, detail: string): Promise<boolean> {
  const finish = 'Finish Review';
  return (await ask(`Finish the review of pull request #${number}?`, detail, finish)) === finish;
}
