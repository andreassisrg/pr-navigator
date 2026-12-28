import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { build } from 'esbuild';
import { beforeEach, describe, expect, it } from 'vitest';
import { hold, isHeld, withLock } from '../../src/review/lease';
import { git, openSession } from '../fixtures';
import { fixture, second, rewritten, storage, store, request, useVersions } from './versions';

useVersions();

describe('taking turns', () => {
  beforeEach(() => { mkdirSync(storage); });

  it('runs one at a time and leaves nothing behind', async () => {
    let running = 0;
    let most = 0;
    await Promise.all(Array.from({ length: 6 }, () => withLock(storage, 'a', async () => {
      most = Math.max(most, ++running);
      await new Promise((done) => setTimeout(done, 20));
      running--;
    })));
    expect(most).toBe(1);
    expect(readdirSync(storage)).toEqual([]);
  });

  it('recovers from an owner that died', async () => {
    const child = spawn(process.execPath, ['-e', '']);
    await new Promise((done) => child.on('close', done));
    writeFileSync(join(storage, `a.lock-${child.pid}-x`), '');
    expect(await withLock(storage, 'a', () => Promise.resolve('done'))).toBe('done');
    expect(readdirSync(storage)).toEqual([]);
  });

  it('recovers when the number of a dead owner belongs to another program', async () => {
    writeFileSync(join(storage, `a.lock-${process.ppid}-x`), '');
    utimesSync(join(storage, `a.lock-${process.ppid}-x`), 1, 1);
    expect(await withLock(storage, 'a', () => Promise.resolve('done'))).toBe('done');
  });

  it('believes a live owner', async () => {
    const lease = await hold(storage, 'a.lock-');
    expect(await isHeld(storage, 'a.lock-')).toBe(true);
    await expect(withLock(storage, 'a', () => Promise.resolve(), AbortSignal.timeout(300))).rejects.toThrow();
    await lease.release();
    expect(await isHeld(storage, 'a.lock-')).toBe(false);
  });

  it('keeps a session whole while several processes prepare, update and remove it', async () => {
    const script = join(fixture.root, 'worker.cjs');
    await build({
      stdin: {
        contents: `import { SessionStore } from './src/review/session';
          const [storage, first, second, turn] = process.argv.slice(2);
          const store = new SessionStore(storage);
          const run = async () => {
            for (let i = 0; i < 3; i++) {
              const session = await store.prepare(JSON.parse(first));
              const entered = await store.enter(session);
              await entered?.lease.release();
              if ((i + Number(turn)) % 3 === 2) await store.remove(session);
              else await store.update(session, JSON.parse(i % 2 ? first : second)).catch((error) => { if (!/no longer exists/.test(error.message)) throw error; });
            }
          };
          run().catch((error) => { console.error(error); process.exit(1); });`,
        resolveDir: process.cwd(), loader: 'ts',
      },
      bundle: true, platform: 'node', format: 'cjs', outfile: script,
    });
    const results = await Promise.all([0, 1, 2].map((turn) => new Promise<string>((done) => {
      const child = spawn(process.execPath, [script, storage, JSON.stringify(request()), JSON.stringify(request(rewritten)), String(turn)]);
      let errors = '';
      child.stderr.on('data', (chunk) => { errors += String(chunk); });
      child.on('close', (code) => done(`${code}${errors}`));
    })));
    expect(results).toEqual(['0', '0', '0']);
    const session = await openSession(store, request());
    await store.update(session, request(second));
    expect(git(session.headPath, 'status', '--porcelain')).toBe('M .vscode/settings.json');
    expect(readdirSync(storage)).toEqual([basename(session.root)]);
  }, 60_000);
});
