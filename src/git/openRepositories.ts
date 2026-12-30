import { basename } from 'node:path';
import * as vscode from 'vscode';
import { findGitHubRepositories, findRepositoryFolders, type LocalRepository } from './repositories';

/** The repository that the user last picked in the explorer. */
const chosenKey = 'prNavigator.chosenRepository';

/** The repositories this window works with: the open folders, and one picked among those inside of them. */
export class OpenRepositories {
  constructor(private readonly state: vscode.Memento) {}

  /** The picked folder, as long as it belongs to this window. */
  get chosen(): string | undefined {
    const folder = this.state.get<string>(chosenKey);
    return folder && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(folder)) ? folder : undefined;
  }

  async choose(folder: string): Promise<LocalRepository> {
    const [repository] = await findGitHubRepositories([folder]);
    if (!repository) throw new Error(`"${basename(folder)}" is not a clone of a GitHub repository.`);
    await this.state.update(chosenKey, folder);
    return repository;
  }

  find(): Promise<LocalRepository[]> {
    const { chosen } = this;
    return findGitHubRepositories([...openFolders(), ...(chosen ? [chosen] : [])]);
  }

  /** Every clone in the open folders, whether it is on GitHub or not. */
  async folders(): Promise<string[]> {
    return (await Promise.all(openFolders().map((folder) => findRepositoryFolders(folder)))).flat();
  }
}

export function openFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter(({ uri }) => uri.scheme === 'file').map(({ uri }) => uri.fsPath);
}
