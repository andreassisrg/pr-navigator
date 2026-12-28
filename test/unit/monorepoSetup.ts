import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach } from 'vitest';
import { describeCommand } from '../../src/dependencies/commands';
import { type MissingDependencies } from '../../src/dependencies/dependencies';
import { SessionStore } from '../../src/review/session';
import { type Fixture, git, openSession, removeFixture, write } from '../fixtures';
import { createMonorepo, monorepoRequest } from '../monorepo';

export let fixture: Fixture;
const environment = { ...process.env };

/** Gives each test of a file a monorepo of its own. */
export function useMonorepo(): void {
  beforeEach(() => { fixture = createMonorepo(); });
  afterEach(() => {
    process.env = { ...environment };
    removeFixture(fixture);
  });
}

export const prepare = () => openSession(new SessionStore(join(fixture.root, 'sessions')), monorepoRequest(fixture));

/** Commits files on top of the pull request, which becomes its new head. */
export function changeHead(files: Record<string, string>): void {
  git(fixture.remote, 'checkout', '-q', 'feature');
  write(fixture.remote, files);
  git(fixture.remote, 'add', '-Af');
  git(fixture.remote, 'commit', '-qm', 'more');
  fixture.headSha = git(fixture.remote, 'rev-parse', 'HEAD');
  git(fixture.remote, 'checkout', '-q', 'main');
}

/** Every file, folder and link below a folder, to prove that nothing changed. */
export function snapshot(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    const { mtimeMs } = lstatSync(path);
    if (entry.isSymbolicLink()) return [`${path} -> ${readlinkSync(path)} ${mtimeMs}`];
    return entry.isDirectory() ? [`${path} ${mtimeMs}`, ...snapshot(path)] : [`${path} ${mtimeMs} ${readFileSync(path, 'hex')}`];
  });
}

export function resolveFrom(worktree: string, name: string, from = 'packages/app/main.ts'): string | undefined {
  const { resolvedModule } = ts.resolveModuleName(name, join(worktree, from), { moduleResolution: ts.ModuleResolutionKind.Bundler }, ts.sys);
  return resolvedModule && realpathSync(resolvedModule.resolvedFileName);
}

export const summary = (missing: MissingDependencies[]) =>
  missing.map(({ side, root, commands }) => `${side}:${root.dir}: ${commands.map(describeCommand).join(' && ')}`);
