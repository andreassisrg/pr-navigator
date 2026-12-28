import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withLock } from '../../src/review/lease';
import { openSession, write } from '../fixtures';
import { linkFolder } from '../monorepo';
import { fixture, storage, store, request, useVersions } from './versions';

useVersions();

describe('finishing a review', () => {
  it('removes only the session, not what it links to', async () => {
    const session = await openSession(store, request());
    const outside = join(fixture.root, `outside-${basename(storage)}`);
    write(outside, { 'keep.txt': 'x' });
    linkFolder(outside, join(session.headPath, 'node_modules', 'linked'));
    write(storage, { 'unrelated.txt': 'x' });
    await store.remove(session);
    expect(readdirSync(storage)).toEqual(['unrelated.txt']);
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('x');
  });

  it('removes a link in place of a session without following it', async () => {
    const outside = join(fixture.root, `outside-${basename(storage)}`);
    write(outside, { 'keep.txt': 'x' });
    mkdirSync(storage);
    const root = join(storage, 'octo-demo-7-0123abcd');
    symlinkSync(outside, root, 'junction');
    writeFileSync(`${root}.finished`, '');
    await store.sweep();
    expect(readdirSync(storage)).toEqual([]);
    expect(existsSync(join(outside, 'keep.txt'))).toBe(true);
  });

  it('refuses folders that are not its own', async () => {
    const session = await openSession(store, request());
    await expect(store.remove({ ...session, root: fixture.clone })).rejects.toThrow(/not a review/);
    await expect(store.remove({ ...session, root: storage })).rejects.toThrow(/not a review/);
    await expect(store.remove({ ...session, root: join(storage, 'other') })).rejects.toThrow(/not a review/);
    expect(existsSync(session.root)).toBe(true);
  });

  it('waits for the window to close', async () => {
    const session = await openSession(store, request());
    const entered = await store.enter(session);
    expect((await store.list()).map(({ open }) => open)).toEqual([true]);
    await expect(store.remove(session)).rejects.toThrow(/open in another window/);
    await store.finish(session);
    await store.sweep();
    expect(existsSync(session.root)).toBe(true);
    await entered?.lease.release();
    await store.sweep();
    expect(readdirSync(storage)).toEqual([]);
  });

  it('keeps a finished review that is opened again', async () => {
    const session = await openSession(store, request());
    await store.finish(session);
    expect(await store.list()).toEqual([]);
    await openSession(store, request());
    await store.sweep();
    expect((await store.list()).map((review) => review.session)).toEqual([session]);
  });

  it('removes what a language server wrote after the review was removed', async () => {
    const session = await openSession(store, request());
    write(storage, { 'octo-demo-9-0123abcd/base/target/out.txt': 'x', 'unrelated/file.txt': 'x' });
    await store.sweep();
    expect(readdirSync(storage).sort()).toEqual([basename(session.root), 'unrelated'].sort());
  });

  it('leaves a review alone while it is being prepared', async () => {
    const name = 'octo-demo-9-0123abcd';
    write(storage, { [`${name}/repo/HEAD`]: 'x' });
    await withLock(storage, name, () => store.sweep());
    expect(existsSync(join(storage, name))).toBe(true);
  });

  it('completes a removal that was interrupted', async () => {
    const session = await openSession(store, request());
    write(storage, { [`${basename(session.root)}.removing-1/base/file.txt`]: 'x' });
    await store.sweep();
    expect(readdirSync(storage)).toEqual([basename(session.root)]);
  });
});
