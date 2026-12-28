import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { SessionStore, type ReviewSession, type SessionRequest } from '../../src/review/session';
import { createFixture, type Fixture, forcePush, git, push, type Push, removeFixture } from '../fixtures';

export let fixture: Fixture;
export let second: Push;
export let rewritten: Push;
export let storage: string;
export let store: SessionStore;
let count = 0;

/** Gives each test of a file an empty store and a pull request with three versions. */
export function useVersions(): void {
  beforeAll(() => {
    fixture = createFixture();
    second = push(fixture);
    rewritten = forcePush(fixture);
  });
  afterAll(() => removeFixture(fixture));
  beforeEach(() => {
    storage = join(fixture.root, `storage${count++}`);
    store = new SessionStore(storage);
  });
}

export const request = ({ headSha, baseSha }: Push = fixture): SessionRequest => ({
  clonePath: fixture.clone,
  fetchUrl: fixture.remote,
  pullRequest: {
    owner: 'octo', repo: 'demo', number: 7, title: 'Modernize', author: 'someone',
    url: 'https://github.com/octo/demo/pull/7', headSha, mergeBaseSha: baseSha,
  },
});
/** What a side shows, including files git does not know about. */
export const state = ({ basePath, headPath }: ReviewSession) => [basePath, headPath].map((path) => ({
  sha: git(path, 'rev-parse', 'HEAD'), status: git(path, 'status', '--porcelain'),
  settings: readFileSync(join(path, '.vscode/settings.json'), 'utf8'), files: readdirSync(join(path, 'src')).sort(),
}));
export const stored = async (session: ReviewSession) => (await store.fromWorkspaceFile(session.workspaceFile))!;
/** Runs something in the middle of an update, between fetching and replacing the files. */
export const during = (hook: () => void) => async (work: () => Promise<ReviewSession>) => { hook(); await work(); };
