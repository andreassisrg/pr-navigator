import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Dependencies } from '../../src/dependencies/dependencies';
import { git as runGit } from '../../src/git/git';
import { type Fixture, git, openSession, removeFixture, write } from '../fixtures';
import { createMonorepo, monorepoRequest } from '../monorepo';
import { rewritten, store, request, useVersions } from './versions';

useVersions();

describe('dependencies across updates', () => {
  let mono: Fixture;
  beforeEach(() => { mono = createMonorepo(); });
  const cleanup = () => removeFixture(mono);

  it('never writes through its links into the clone, and links the new version again', async () => {
    try {
      git(mono.remote, 'checkout', '-q', '--detach', mono.headSha);
      write(mono.remote, { 'node_modules/left/index.d.ts': 'evil', 'packages/greet/index.ts': 'export const greet = 2;\n' });
      git(mono.remote, 'add', '-Af');
      git(mono.remote, 'commit', '-qm', 'tracks a package');
      const headSha = git(mono.remote, 'rev-parse', 'HEAD');
      const session = await openSession(store, monorepoRequest(mono));
      await new Dependencies(session).reuse();
      const linked = join(session.headPath, 'node_modules', 'left', 'index.d.ts');
      const original = readFileSync(linked, 'utf8');
      const next = monorepoRequest({ ...mono, headSha });
      await store.update(session, next);
      expect(readFileSync(join(mono.clone, 'node_modules/left/index.d.ts'), 'utf8')).toBe(original);
      expect(readFileSync(linked, 'utf8')).toBe('evil');

      await store.update(session, monorepoRequest(mono));
      expect(existsSync(linked)).toBe(false);
      await new Dependencies(session).reuse();
      expect(readFileSync(linked, 'utf8')).toBe(original);
    } finally {
      cleanup();
    }
  });

  it('offers packages again when a later update asks for the ones it dropped', async () => {
    try {
      const session = await openSession(store, monorepoRequest(mono));
      const lockfile = join(session.headPath, 'tools', 'package-lock.json');
      const [current, marker] = [readFileSync(lockfile, 'utf8'), join(session.root, 'installed.json')];
      const target = (await new Dependencies(session).reuse()).missing.find(({ root }) => root.dir === 'tools')!;
      writeFileSync(marker, JSON.stringify({ 'head:javascript:tools': target.version }));
      write(join(session.headPath, 'tools', 'node_modules', 'old'), { 'index.js': '' });
      expect((await new Dependencies(session).reuse()).missing.map(({ root }) => root.dir)).not.toContain('tools');
      writeFileSync(lockfile, `${current}\n`);
      const changed = (await new Dependencies(session).reuse()).missing.find(({ root }) => root.dir === 'tools');
      expect(changed?.version).not.toBe(target.version);
      writeFileSync(lockfile, current);
      expect((await new Dependencies(session).reuse()).missing.map(({ root }) => root.dir)).toContain('tools');
    } finally {
      cleanup();
    }
  });

  it.skipIf(process.platform === 'win32')('never uses a folder of the pull request as a repository', async () => {
    try {
      const session = await openSession(store, monorepoRequest(mono));
      const [tools, ran] = [join(session.headPath, 'tools'), join(session.root, 'ran')];
      mkdirSync(join(tools, 'objects'));
      write(tools, {
        HEAD: 'ref: refs/heads/main\n', 'refs/x': '',
        config: `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "touch '${ran}'; false"\n`,
      });
      writeFileSync(join(session.root, 'installed.json'), JSON.stringify({ 'head:javascript:tools': 'another' }));
      await new Dependencies(session).reuse();
      expect(existsSync(ran)).toBe(false);
      await expect(runGit(['ls-files'], { cwd: tools })).rejects.toThrow(/bare repository/);
      expect(existsSync(ran)).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('continues after a git that was killed while downloading', async () => {
    const session = await openSession(store, request());
    for (const lock of ['shallow.lock', 'refs/review/head.lock']) writeFileSync(join(session.root, 'repo.git', lock), '');
    await store.update(session, request(rewritten));
    expect(git(session.headPath, 'rev-parse', 'HEAD')).toBe(rewritten.headSha);
  });

  it('drops packages installed for another lockfile', async () => {
    try {
      const session = await openSession(store, monorepoRequest(mono));
      const old = join(session.headPath, 'tools', 'node_modules', 'old');
      write(old, { 'index.js': '' });
      writeFileSync(join(session.root, 'installed.json'), JSON.stringify({ 'head:javascript:tools': 'another' }));
      const { missing } = await new Dependencies(session).reuse();
      expect(missing.map(({ root }) => root.dir)).toEqual(['tools']);
      expect(existsSync(old)).toBe(false);
    } finally {
      cleanup();
    }
  });
});
