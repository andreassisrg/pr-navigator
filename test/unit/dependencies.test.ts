import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Dependencies } from '../../src/dependencies/dependencies';
import { write } from '../fixtures';
import { linkFolder } from '../monorepo';
import { changeHead, fixture, prepare, resolveFrom, snapshot, summary, useMonorepo } from './monorepoSetup';

useMonorepo();

describe('reusing node_modules', () => {
  it('resolves packages of the monorepo to the version of each side, and libraries to the clone', async () => {
    const session = await prepare();
    const { linked } = await new Dependencies(session).reuse();
    expect(linked).toBe(true);
    for (const [side, worktree] of [['base', session.basePath], ['head', session.headPath]] as const) {
      const resolved = resolveFrom(worktree, '@acme/greet') ?? '';
      expect(resolved).toBe(join(worktree, 'packages', 'greet', 'index.ts'));
      expect(readFileSync(resolved, 'utf8')).toContain(`'${side}'`);
      expect(resolveFrom(worktree, 'left')).toBe(join(fixture.clone, 'node_modules', 'left', 'index.d.ts'));
      expect(resolveFrom(worktree, 'deep')).toBe(join(fixture.clone, 'packages', 'app', 'node_modules', 'deep', 'index.d.ts'));
      expect(existsSync(join(worktree, 'node_modules', '@types', 'thing', 'index.d.ts'))).toBe(true);
    }
  });

  it('decides by the lockfile of each side and folder', async () => {
    const { missing } = await new Dependencies(await prepare()).reuse();
    expect(summary(missing)).toEqual(['head:tools: npm ci --prefix .']);
  });

  it('asks to install what the clone never installed', async () => {
    rmSync(join(fixture.clone, 'node_modules'), { recursive: true });
    rmSync(join(fixture.clone, 'packages', 'app', 'node_modules'), { recursive: true });
    const { missing } = await new Dependencies(await prepare()).reuse();
    expect(summary(missing)).toEqual(['head:: npm ci', 'head:tools: npm ci --prefix .', 'base:: npm ci']);
  });

  it('understands the layout of pnpm', async () => {
    rmSync(join(fixture.clone, 'node_modules'), { recursive: true });
    const store = join(fixture.clone, 'node_modules', '.pnpm', 'left@1.0.0', 'node_modules');
    write(store, {
      'left/package.json': '{"name":"left","version":"1.0.0","types":"index.d.ts"}',
      'left/index.d.ts': 'export { right } from "right";\n',
      'right/package.json': '{"name":"right","version":"1.0.0","types":"index.d.ts"}',
      'right/index.d.ts': 'export const right: 1;\n',
    });
    linkFolder(join(store, 'left'), join(fixture.clone, 'node_modules', 'left'));
    linkFolder(join(fixture.clone, 'packages', 'greet'), join(fixture.clone, 'packages', 'app', 'node_modules', '@acme', 'greet'));
    const session = await prepare();
    await new Dependencies(session).reuse();
    const left = resolveFrom(session.headPath, 'left') ?? '';
    expect(left).toBe(join(store, 'left', 'index.d.ts'));
    expect(resolveFrom(store, 'right', relative(store, left))).toBe(join(store, 'right', 'index.d.ts'));
    expect(resolveFrom(session.headPath, '@acme/greet')).toBe(join(session.headPath, 'packages', 'greet', 'index.ts'));
  });

  it('leaves out packages of the clone that a side does not have, and links that leave the clone', async () => {
    write(fixture.clone, { 'packages/local/index.ts': 'export {};\n' });
    write(fixture.root, { 'outside/index.d.ts': 'export {};\n' });
    linkFolder(join(fixture.clone, 'packages', 'local'), join(fixture.clone, 'node_modules', 'local'));
    linkFolder(join(fixture.root, 'outside'), join(fixture.clone, 'node_modules', 'outside'));
    const session = await prepare();
    await new Dependencies(session).reuse();
    expect(readdirSync(join(session.headPath, 'node_modules')).sort()).toEqual(['.pr-navigator', '@acme', '@types', 'left']);
  });

  it('never follows a folder of the pull request that leads outside the clone', async () => {
    write(fixture.root, { 'outside/package-lock.json': '{}', 'outside/node_modules/secret/index.d.ts': 'export {};\n' });
    linkFolder(join(fixture.root, 'outside'), join(fixture.clone, 'escape'));
    changeHead({ 'escape/package-lock.json': '{}', 'escape/package.json': '{}' });
    const session = await prepare();
    const { missing } = await new Dependencies(session).reuse();
    expect(summary(missing)).toContain('head:escape: npm ci --prefix .');
    expect(existsSync(join(session.headPath, 'escape', 'node_modules'))).toBe(false);
  });

  it('keeps a node_modules that the repository tracks', async () => {
    changeHead({ 'node_modules/left/index.d.ts': 'export const left: "tracked";\n' });
    const session = await prepare();
    await new Dependencies(session).reuse();
    expect(readdirSync(join(session.headPath, 'node_modules'))).toEqual(['left']);
    expect(lstatSync(join(session.headPath, 'node_modules', 'left')).isSymbolicLink()).toBe(false);
  });

  it('does not rebuild links that are still right, and does when the clone installs again', async () => {
    const dependencies = new Dependencies(await prepare());
    await dependencies.reuse();
    expect((await dependencies.reuse()).linked).toBe(false);
    write(fixture.clone, { 'node_modules/added/index.d.ts': 'export {};\n' });
    expect((await dependencies.reuse()).linked).toBe(true);
  });

  it('does not touch the clone, even when the session is removed', async () => {
    const session = await prepare();
    const before = snapshot(fixture.clone);
    await new Dependencies(session).reuse();
    expect(lstatSync(join(session.headPath, 'node_modules', 'left')).isSymbolicLink()).toBe(true);
    await rm(session.root, { recursive: true, force: true, maxRetries: 5 });
    expect(existsSync(session.root)).toBe(false);
    expect(snapshot(fixture.clone)).toEqual(before);
  });
});
