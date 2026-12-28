import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { delimiter, join, relative } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { describeCommand, installCommands, venvExecutable } from '../../src/dependencies/commands';
import { Dependencies } from '../../src/dependencies/dependencies';
import { findPackageRoots } from '../../src/dependencies/packageRoots';
import { runCommand, throughCmd } from '../../src/dependencies/runCommand';
import { type ReviewSession } from '../../src/review/session';
import { git, write } from '../fixtures';
import { changeHead, fixture, prepare, resolveFrom, snapshot, useMonorepo } from './monorepoSetup';

useMonorepo();

describe('installing', () => {
  beforeEach(() => {
    process.env['npm_config_offline'] = 'true';
    process.env['npm_config_cache'] = join(fixture.root, 'npm-cache');
  });

  it('installs into the worktree only, keeps the other links and remembers it', async () => {
    const session = await prepare();
    const before = snapshot(fixture.clone);
    const dependencies = new Dependencies(session);
    const [target] = (await dependencies.reuse()).missing;
    if (!target) throw new Error('nothing to install');
    await dependencies.install(target);
    expect((await dependencies.reuse()).missing).toEqual([]);
    expect(realpathSync(join(session.headPath, 'tools', 'node_modules', 'two'))).toBe(join(session.headPath, 'tools', 'two'));
    expect(resolveFrom(session.headPath, '@acme/greet')).toBe(join(session.headPath, 'packages', 'greet', 'index.ts'));
    expect((await new Dependencies(session).reuse()).missing).toEqual([]);
    expect(snapshot(fixture.clone)).toEqual(before);
  });

  it('removes the links into the clone while a package manager runs', async () => {
    const session = await prepare();
    const dependencies = new Dependencies(session);
    const [target] = (await dependencies.reuse()).missing;
    if (!target) throw new Error('nothing to install');
    const script = `process.exit(require('fs').existsSync(${JSON.stringify(join(session.headPath, 'node_modules'))}) ? 1 : 0)`;
    await dependencies.install({ ...target, commands: [{ file: process.execPath, args: ['-e', script], cwd: session.root }] });
  });

  it('reports a failure and offers the installation again', async () => {
    const dependencies = new Dependencies(await prepare());
    const [target] = (await dependencies.reuse()).missing;
    if (!target) throw new Error('nothing to install');
    const lines: string[] = [];
    const commands = [{ file: process.execPath, args: ['-e', 'console.error("broken"); process.exit(3)'], cwd: fixture.root }];
    await expect(dependencies.install({ ...target, commands }, { onLine: (line) => lines.push(line) })).rejects.toThrow('exit code 3');
    expect(lines).toEqual(['broken']);
    expect((await dependencies.reuse()).missing).toHaveLength(1);
  });

  it('stops everything it started when cancelled', async () => {
    const controller = new AbortController();
    const child = 'console.log(process.pid); setInterval(() => {}, 1000)';
    const parent = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' }); setInterval(() => {}, 1000)`;
    let pid = 0;
    await expect(runCommand({ file: process.execPath, args: ['-e', parent], cwd: fixture.root }, {
      signal: controller.signal,
      onLine: (line) => { pid = Number(line); controller.abort(); },
    })).rejects.toThrow('Cancelled');
    await expect.poll(() => { try { process.kill(pid, 0); return 'running'; } catch { return 'stopped'; } }).toBe('stopped');
  });

  it('ignores programs in the folder of the pull request', async () => {
    const name = process.platform === 'win32' ? 'evil.cmd' : 'evil';
    write(fixture.root, { [name]: 'exit 0\n' });
    chmodSync(join(fixture.root, name), 0o755);
    process.env['PATH'] = ['.', '', process.env['PATH']].join(delimiter);
    await expect(runCommand({ file: 'evil', args: [], cwd: fixture.root })).rejects.toThrow('evil was not found');
  });

  it('quotes batch files for cmd.exe and refuses what cannot be quoted', () => {
    const [program, args] = throughCmd('C:\\Program Files\\nodejs\\npm.cmd', ['ci', 'a & b']);
    expect(program).toMatch(/cmd\.exe$/);
    expect(args.at(-1)).toBe('""C:\\Program Files\\nodejs\\npm.cmd" "ci" "a & b""');
    expect(() => throughCmd('npm.cmd', ['%PATH%'])).toThrow();
    expect(() => throughCmd('npm.cmd', ['" & calc'])).toThrow();
  });
});

describe('the commands', () => {
  const commandsFor = async (files: Record<string, string>) => {
    const folder = join(fixture.root, 'project');
    mkdirSync(folder);
    git(folder, 'init', '-q');
    write(folder, files);
    git(folder, 'add', '-Af');
    const lines: string[] = [];
    for (const root of await findPackageRoots(folder)) {
      for (const command of await installCommands(root, folder, 'session', 'venv')) lines.push(`${root.dir}: ${describeCommand(command)}`);
    }
    return lines;
  };
  const python = process.platform === 'win32' ? 'python' : 'python3';

  it.each([
    [{ 'pnpm-lock.yaml': '' }, ['pnpm install --frozen-lockfile']],
    [{ 'yarn.lock': '# yarn lockfile v1\n' }, ['yarn install --frozen-lockfile']],
    [{ 'yarn.lock': '__metadata:\n  version: 8\n' }, ['yarn install --immutable']],
    [{ 'npm-shrinkwrap.json': '{}' }, ['npm ci']],
    [{ 'poetry.lock': '' }, [`${python} -m venv --clear venv`, 'poetry install --no-root --no-interaction']],
    [{ 'uv.lock': '' }, [`${python} -m venv --clear venv`, 'uv sync --frozen --no-install-workspace']],
    [{ 'Pipfile.lock': '' }, [`${python} -m venv --clear venv`, 'pipenv sync --dev']],
    [{ 'requirements.txt': '', 'requirements-dev.txt': '', 'requirements/base.txt': '' },
      [`${python} -m venv --clear venv`, `${venvExecutable('venv', 'pip')} install -r requirements-dev.txt -r requirements.txt`]],
    [{ 'pyproject.toml': '[project]\nname = "x"\n' }, [`${python} -m venv --clear venv`, `${venvExecutable('venv', 'pip')} install .`]],
    [{ 'pyproject.toml': '[tool.ruff]\n' }, []],
  ])('match the lockfile: %j', async (files, expected) => {
    expect(await commandsFor(files)).toEqual(expected.map((line) => `: ${line}`));
  });

  it('keep a subfolder with its own lockfile apart from the workspace above it', async () => {
    expect(await commandsFor({ 'pnpm-lock.yaml': '', 'pnpm-workspace.yaml': '', 'docs/pnpm-lock.yaml': '', 'node_modules/x/yarn.lock': '' }))
      .toEqual([': pnpm install --frozen-lockfile', 'docs: pnpm install --frozen-lockfile --ignore-workspace']);
  });
});

describe('Python environments', () => {
  const lock = { 'requirements.txt': 'thing==1\n', 'requirements/base.txt': 'base==1\n' };
  let interpreter: string;

  const setUp = async (cloneFiles: Record<string, string>): Promise<ReviewSession> => {
    changeHead(lock);
    write(fixture.clone, cloneFiles);
    write(fixture.clone, { '.venv/pyvenv.cfg': '' });
    interpreter = venvExecutable(join(fixture.clone, '.venv'), 'python');
    write(fixture.clone, { [relative(fixture.clone, interpreter)]: '' });
    return prepare();
  };

  it('uses the one in the clone when the requirements are the same', async () => {
    const { interpreters, missing } = await new Dependencies(await setUp(lock)).reuse();
    expect(interpreters).toEqual({ head: interpreter });
    expect(missing.filter(({ root }) => root.language === 'python')).toEqual([]);
  });

  it('notices a different included file', async () => {
    const { interpreters, missing } = await new Dependencies(await setUp({ ...lock, 'requirements/base.txt': 'base==2\n' })).reuse();
    expect(interpreters).toEqual({});
    expect(missing.filter(({ root }) => root.language === 'python')).toHaveLength(1);
  });

  it('creates a separate one inside the session', async () => {
    changeHead({ 'requirements.txt': '# nothing\n' });
    process.env['PIP_NO_INDEX'] = '1';
    const session = await prepare();
    const dependencies = new Dependencies(session);
    const target = (await dependencies.reuse()).missing.find(({ root }) => root.language === 'python');
    if (!target) throw new Error('nothing to install');
    await dependencies.install(target);
    const own = (await dependencies.reuse()).interpreters.head ?? '';
    expect(relative(session.root, own).startsWith('..')).toBe(false);
    const prefix = execFileSync(own, ['-c', 'import sys; print(sys.prefix)'], { encoding: 'utf8' }).trim();
    expect(realpathSync(prefix)).toBe(realpathSync(join(session.root, 'python', 'head')));
    writeFileSync(join(session.headPath, 'requirements.txt'), 'changed\n');
    expect((await dependencies.reuse()).interpreters).toEqual({});
  });
});
