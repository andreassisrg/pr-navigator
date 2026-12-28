import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { otherProjects } from '../../languages/otherProjects';
import { projects, type Project } from '../../languages/projects';
import { until } from '../window';

const language = process.env['PR_NAVIGATOR_LANGUAGE'] ?? '';
const project = ({ ...projects, ...otherProjects } as Record<string, Project>)[language]!;
const patience = 540_000;

/** What the guide asks for: a regular project first, so that the extension can finish installing its server. */
it(`uses ${language} for the first time in a regular project`, async function () {
  this.timeout(patience + 30_000);
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  assert.ok(root);
  const { path, created } = project.only.head;
  const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(root, project.main));
  await vscode.window.showTextDocument(document);
  const position = document.positionAt(document.getText().lastIndexOf(created) + 1);
  const target = vscode.Uri.joinPath(root, path).toString();
  await until('a definition', async () => {
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
    return found.some((entry) => ('targetUri' in entry ? entry.targetUri : entry.uri).toString() === target) || undefined;
  }, patience);
});
