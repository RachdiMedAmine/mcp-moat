import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../src/config.js';
import { compileDestinations, type DestinationRule } from '../src/destinations.js';
import {
  renderConfig,
  runInitCommand,
  trustRepositories,
  type VisibilityCheck,
} from '../src/init-command.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-trust-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function init(trust: string[], visibility: VisibilityCheck, packs = ['github']) {
  const configPath = path.join(dir, `${String(Math.random()).slice(2)}.yaml`);
  let stdout = '';
  let stderr = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  const code = await runInitCommand(
    { configPath, packs, folder: undefined, trust },
    undefined,
    visibility,
  );
  vi.restoreAllMocks();
  const written = await readFile(configPath, 'utf8').catch(() => undefined);
  return { code, stdout, stderr, written };
}

const notPublic: VisibilityCheck = () => Promise.resolve('not public');

describe('init --trust', () => {
  it('trusts the repository on every rule whose destination is a repository', async () => {
    const yaml = await renderConfig(['github'], undefined, false, ['me/notes', 'me/plans']);
    const server = parseConfig(yaml).servers.github;
    if (server === undefined) throw new Error('no github server');
    const rules: DestinationRule[] = Object.values(server.tools).flatMap((rule) =>
      typeof rule === 'object' && rule.to ? [rule.to] : [],
    );
    const repositoryRules = rules.filter((to) => to.args[0] === 'owner/repo');
    expect(repositoryRules.length).toBeGreaterThan(15);
    for (const to of repositoryRules) expect(to.trusted).toEqual(['me/notes', 'me/plans']);
    expect(yaml).toContain('# Trusted by init: me/notes, me/plans. GitHub did not show them');

    const write = compileDestinations(repositoryRules[0] ?? { args: [] });
    const declared = new Set(['owner', 'repo', 'parent_owner', 'parent_repo', 'title']);
    expect(write.read({ owner: 'me', repo: 'notes', title: 'x' }, declared).safe).toBe('trusted');
    expect(write.read({ owner: 'me', repo: 'public', title: 'x' }, declared).safe).toBe(undefined);
    // Names on GitHub ignore case, so a differently spelled name is asked about, not trusted.
    expect(write.read({ owner: 'Me', repo: 'notes', title: 'x' }, declared).safe).toBe(undefined);
  });

  it('leaves the pack as it is without --trust', async () => {
    const pack = await renderConfig(['github'], undefined);
    expect(trustRepositories(pack, [])).toBe(pack);
    expect(pack).not.toContain('trusted: ["');
  });

  it('writes the config when GitHub does not show the repository to the public', async () => {
    const asked: string[] = [];
    const { code, stdout, written } = await init(['me/notes'], (repository) => {
      asked.push(repository);
      return Promise.resolve('not public');
    });
    expect(code).toBe(0);
    expect(asked).toEqual(['me/notes']);
    expect(written).toContain('trusted: ["me/notes"]');
    expect(stdout).toContain('Writes to me/notes go through without a question');
    expect(stdout).toContain('check that it is yours and spelled right');
  });

  it('refuses a public repository and writes nothing', async () => {
    const { code, stderr, written } = await init(['me/site', 'me/notes'], (repository) =>
      Promise.resolve(repository === 'me/site' ? 'public' : 'not public'),
    );
    expect(code).toBe(2);
    expect(stderr).toMatch(/me\/site is public, so anyone can read what is written to it/);
    expect(written).toBe(undefined);
  });

  it('refuses when it cannot tell whether the repository is public', async () => {
    const { code, stderr, written } = await init(['me/notes'], () =>
      Promise.reject(new Error('GitHub answered 403')),
    );
    expect(code).toBe(2);
    expect(stderr).toMatch(/cannot tell whether me\/notes is public: GitHub answered 403/);
    expect(written).toBe(undefined);
  });

  it.each([['me/*'], ['me/{notes,site}'], ['me'], ['me/notes/x'], ['me/..'], ['-me/notes']])(
    'refuses %s without asking GitHub',
    async (repository) => {
      const check = vi.fn(notPublic);
      const { code, stderr } = await init([repository], check);
      expect(code).toBe(2);
      expect(stderr).toMatch(/--trust takes one repository by its full name/);
      expect(check).not.toHaveBeenCalled();
    },
  );

  it('is only for the github pack', async () => {
    const { code, stderr } = await init(['me/notes'], notPublic, ['notion']);
    expect([code, stderr]).toEqual([2, expect.stringMatching(/--trust is for the github pack/)]);
  });
});
