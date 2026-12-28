import { stat } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { Environment } from '../environment';
import { ask } from '../notify';
import type { ReviewSession, SessionStore } from './session';

/** When a review last gave its window back. */
const returning = 'prNavigator.returning';

type Place = 'here' | 'newWindow';

/** Swaps the project in this window for a review, and back. */
export class Windows {
  /** Replaced in tests, which cannot click a modal. */
  choosePlace = askWhere;

  constructor(private readonly environment: Environment, private readonly store: SessionStore, private readonly state: vscode.Memento) {}

  /** Shows a review in place of the project. One that another window shows is brought to the front instead. */
  async enter(session: ReviewSession): Promise<void> {
    const target = vscode.Uri.file(session.workspaceFile);
    if (await this.store.isOpen(session)) return this.environment.openWindow(target);
    const losses = describeInterruptions();
    const place = losses ? await this.choosePlace(session.pullRequest.number, losses) : 'here';
    if (!place) return;
    const project = await this.currentProject();
    if (project) await this.store.rememberProject(session, project);
    await this.environment.openWindow(target, place === 'newWindow');
  }

  /** Brings the project back. */
  async leave(session: ReviewSession): Promise<void> {
    const project = await this.projectOf(session);
    if (!project) return this.environment.closeWindow();
    await this.state.update(returning, Date.now());
    await this.environment.openWindow(project);
    // Another window may show the project already. It comes to the front, and this one stays as it is.
    const timer = setTimeout(() => {
      // VS Code may still be asking about unsaved files.
      if (!vscode.workspace.textDocuments.some(({ isDirty }) => isDirty)) void this.environment.closeWindow();
    }, 15_000);
    timer.unref();
  }

  /** Shows the pull requests again in a project that a review took the place of. */
  async welcomeBack(): Promise<void> {
    const since = Date.now() - this.state.get(returning, 0);
    if (since > 60_000) return;
    await this.state.update(returning, undefined);
    await vscode.commands.executeCommand('workbench.view.extension.prNavigator');
  }

  private async currentProject(): Promise<string | undefined> {
    const { workspaceFile, workspaceFolders } = vscode.workspace;
    if (workspaceFile?.scheme === 'file') {
      // From one review straight to another: both belong to the same project.
      const review = await this.store.fromWorkspaceFile(workspaceFile.fsPath);
      return review ? this.store.projectOf(review) : workspaceFile.toString();
    }
    return workspaceFolders?.length === 1 ? workspaceFolders[0]?.uri.toString() : undefined;
  }

  private async projectOf(session: ReviewSession): Promise<vscode.Uri | undefined> {
    const remembered = await this.store.projectOf(session);
    const candidates = [...(remembered ? [vscode.Uri.parse(remembered)] : []), vscode.Uri.file(session.clonePath)];
    for (const uri of candidates) {
      if (uri.scheme === 'file' && (await stat(uri.fsPath).then(() => true, () => false))) return uri;
    }
    return undefined;
  }
}

/** What VS Code ends when a window shows another folder, or nothing. */
function describeInterruptions(): string | undefined {
  const unsaved = vscode.workspace.textDocuments.filter(({ isDirty }) => isDirty).length;
  // One that nobody typed in has nothing to lose.
  const terminals = vscode.window.terminals.filter(({ state, exitStatus }) => state.isInteractedWith && !exitStatus).length;
  const parts = [
    unsaved > 0 && (unsaved === 1 ? 'One file has unsaved changes.' : `${unsaved} files have unsaved changes.`),
    terminals > 0 && (terminals === 1 ? 'A terminal is open, and what runs in it will stop.' : `${terminals} terminals are open, and what runs in them will stop.`),
    vscode.debug.activeDebugSession && 'The debugging session will stop.',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

async function askWhere(number: number, interruptions: string): Promise<Place | undefined> {
  const here = 'Open Here';
  const elsewhere = 'Open in New Window';
  const choice = await ask(`Open pull request #${number} in place of this project?`,
    `${interruptions}\n\nFinishing the review brings the project back.`, here, elsewhere);
  return choice === here ? 'here' : choice === elsewhere ? 'newWindow' : undefined;
}
