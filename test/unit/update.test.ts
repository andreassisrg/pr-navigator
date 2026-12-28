import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findMovedLines } from '../../src/comments/movedLines';
import { readRenames } from '../../src/review/checkout';
import { RestoreError, SessionStore } from '../../src/review/session';
import { git, openSession } from '../fixtures';
import { fixture, second, rewritten, storage, store, request, state, stored, during, useVersions } from './versions';

useVersions();

describe('updating a session', () => {
  it('moves to new commits and back to what a fresh session would show', async () => {
    const session = await openSession(store, request());
    const { root } = session;
    for (const version of [second, rewritten, fixture]) {
      await store.update(session, request(version));
      const fresh = await openSession(new SessionStore(join(storage, `fresh-${version.headSha}`)), request(version));
      const now = await stored(session);
      expect(state(now)).toEqual(state(fresh));
      expect(now.files).toEqual(fresh.files);
      expect(now).toMatchObject({ root, workspaceFile: session.workspaceFile, pullRequest: { headSha: version.headSha, mergeBaseSha: version.baseSha } });
    }
  });

  it('leaves the clone untouched', async () => {
    const snapshot = () => [git(fixture.clone, 'status', '--porcelain', '--branch'), git(fixture.clone, 'for-each-ref'), git(fixture.clone, 'worktree', 'list')];
    const before = snapshot();
    const session = await openSession(store, request());
    await store.update(session, request(rewritten));
    expect(snapshot()).toEqual(before);
  });

  it.each([
    ['the network fails', { fetchUrl: 'missing' }],
    ['it is cancelled at the start', { signal: AbortSignal.abort() }],
  ])('keeps the previous version when %s', async (_name, overrides) => {
    const session = await openSession(store, request());
    const before = state(session);
    await expect(store.update(session, { ...request(rewritten), ...overrides })).rejects.toThrow();
    expect(state(session)).toEqual(before);
    expect(await stored(session)).toEqual(session);
  });

  it('brings the previous version back when the new one cannot be recorded', async () => {
    const session = await openSession(store, request());
    const before = state(session);
    const block = join(session.root, 'session.json.new');
    await expect(store.update(session, request(rewritten), during(() => mkdirSync(block)))).rejects.toThrow(/EISDIR|EPERM/);
    expect(state(session)).toEqual(before);
    expect(await stored(session)).toEqual(session);
    rmSync(block, { recursive: true });
    await store.update(session, request(rewritten));
    expect(git(session.headPath, 'rev-parse', 'HEAD')).toBe(rewritten.headSha);
  });

  it.skipIf(process.platform === 'win32')('restores the previous version later when that is not possible right away', async () => {
    const session = await openSession(store, request());
    const before = state(session);
    const folder = join(session.headPath, 'src');
    // The base side comes first and has already changed when this one fails.
    const both = { headSha: second.headSha, baseSha: rewritten.baseSha };
    await expect(store.update(session, request(both), during(() => chmodSync(folder, 0o555)))).rejects.toThrow(RestoreError);
    chmodSync(folder, 0o755);
    const entered = await store.enter(session);
    expect(entered?.problem).toBeUndefined();
    await entered?.lease.release();
    expect(state(session)).toEqual(before);
  });

  it('brings the previous version back when cancelled while the files change', async () => {
    const session = await openSession(store, request());
    const before = state(session);
    const controller = new AbortController();
    const cancelling = store.update(session, { ...request(rewritten), signal: controller.signal }, async (work) => {
      const working = work();
      controller.abort();
      await working;
    });
    await expect(cancelling).rejects.toThrow();
    expect(state(session)).toEqual(before);
  });

  it('repairs a session whose update was cut short, when its window opens', async () => {
    const session = await openSession(store, request());
    const before = state(session);
    writeFileSync(join(session.root, 'updating'), '');
    git(session.basePath, 'checkout', '-qf', fixture.headSha);
    writeFileSync(join(session.root, 'repo.git', 'worktrees', 'head', 'index.lock'), '');
    rmSync(join(session.headPath, 'src'), { recursive: true });
    const entered = await store.enter(session);
    expect(entered?.problem).toBeUndefined();
    expect(state(session)).toEqual(before);
    await entered?.lease.release();
  });

  it('opens an existing session as it is when the pull request moved on', async () => {
    const session = await openSession(store, request());
    expect(await openSession(store, request(second))).toEqual(session);
  });

  it('finds where files and lines went', async () => {
    const session = await openSession(store, request());
    await store.update(session, request(second));
    expect(await readRenames(session.root, fixture.headSha, second.headSha)).toEqual(new Map([['src/modern.ts', 'src/latest.ts']]));
    const [from, to] = [`${fixture.headSha}:src/modern.ts`, `${second.headSha}:src/latest.ts`];
    expect(await findMovedLines(session.root, from, to, { start: 81, end: 81 })).toEqual({ start: 86, end: 86 });
    expect(await findMovedLines(session.root, from, to, { start: 81, end: 82 })).toBeUndefined();
  });
});
