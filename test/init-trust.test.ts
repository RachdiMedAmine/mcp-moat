import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../src/config.js';
import { compileDestinations, type DestinationRule } from '../src/destinations.js';
import { renderConfig, runInitCommand, trustRepositories } from '../src/init-command.js';
import type { Visibility } from '../src/sources.js';

type VisibilityCheck = (repository: string) => Promise<Visibility>;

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
    { configPath, packs, folder: undefined, trust, write: false },
    { image: undefined, visibility, ask: undefined, origin: () => Promise.resolve(undefined) },
  );
  vi.restoreAllMocks();
  const written = await readFile(configPath, 'utf8').catch(() => undefined);
  return { code, stdout, stderr, written };
}

const notPublic: VisibilityCheck = () => Promise.resolve('not public');

describe('init --trust', () => {
  it('trusts the repository on every rule whose destination is a repository', async () => {
    const yaml = await renderConfig(['github'], undefined, { trust: ['me/notes', 'me/plans'] });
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
    const { code, stdout, written } = await init(['me/notes'], (repository: string) => {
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
    const { code, stderr, written } = await init(['me/site', 'me/notes'], (repository: string) =>
      Promise.resolve(repository === 'me/site' ? 'public' : 'not public'),
    );
    expect(code).toBe(2);
    expect(stderr).toMatch(/me\/site is public, so anyone can read what is written to it/);
    expect(written).toBe(undefined);
  });

  it('refuses when it cannot tell whether the repository is public', async () => {
    const { code, stderr, written } = await init(['me/notes'], () => Promise.resolve('unknown'));
    expect(code).toBe(2);
    expect(stderr).toMatch(/cannot tell whether me\/notes is public: GitHub did not answer/);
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

describe('init at a terminal', () => {
  async function run(
    options: Partial<{ packs: string[]; folder: string; trust: string[]; write: boolean }>,
    answers: boolean[] | undefined,
    origin: string | undefined,
    visibility: Visibility = 'not public',
    image?: string,
  ) {
    const configPath = path.join(dir, `${String(Math.random()).slice(2)}.yaml`);
    const asked: string[] = [];
    let stdout = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const code = await runInitCommand(
      { configPath, packs: ['github'], folder: undefined, trust: [], write: false, ...options },
      {
        image,
        visibility: () => Promise.resolve(visibility),
        origin: () => Promise.resolve(origin),
        ask:
          answers === undefined
            ? undefined
            : (question) => {
                asked.push(question);
                return Promise.resolve(answers.shift() ?? false);
              },
      },
    );
    vi.restoreAllMocks();
    const written = await readFile(configPath, 'utf8').catch(() => '');
    return { code, asked, stdout, written };
  }

  it("offers to trust the folder's repository when it is not public", async () => {
    const yes = await run({}, [true], 'me/app');
    expect(yes.asked).toEqual([expect.stringMatching(/repository is me\/app.*\[Y\/n\]/s)]);
    expect(yes.written).toContain('trusted: ["me/app"]');
    const no = await run({}, [false], 'me/app');
    expect(no.written).not.toContain('trusted: ["');
  });

  it('asks nothing about a public repository, or without a terminal', async () => {
    expect((await run({}, [true], 'me/site', 'public')).asked).toEqual([]);
    expect((await run({}, [true], 'me/app', 'unknown')).asked).toEqual([]);
    const away = await run({}, undefined, 'me/app');
    expect(away.written).not.toContain('trusted: ["');
    expect(away.stdout).toMatch(/mcp-moat init .*--trust me\/app github/);
  });

  it('offers to let the agent write in the folder', async () => {
    const yes = await run({ packs: ['filesystem'], folder: dir }, [true], undefined);
    expect(yes.asked).toEqual([expect.stringMatching(/Let the agent write in .*\[Y\/n\]/s)]);
    const pattern = JSON.stringify(`${dir.replaceAll('\\', '/')}/**`);
    expect(yes.written).toContain(`write_file: { args: { path: ${pattern} } }`);
    expect(yes.written).toContain(
      `move_file: { args: { source: ${pattern}, destination: ${pattern} } }`,
    );
    const no = await run({ packs: ['filesystem'], folder: dir }, [false], undefined);
    expect(no.written).toContain('write_file: deny');
  });

  it('writes with --write without asking, and mounts the folder writable in Docker', async () => {
    const flag = await run({ packs: ['filesystem'], folder: dir, write: true }, [], undefined);
    expect(flag.asked).toEqual([]);
    expect(flag.written).not.toContain('write_file: deny');
    const docker = await run(
      { packs: ['filesystem'], folder: dir, write: true },
      undefined,
      undefined,
      'not public',
      'ghcr.io/x/mcp-moat:beta',
    );
    expect(docker.stdout).toContain(JSON.stringify(`<project folder>:${dir}`));
    expect(docker.stdout).not.toContain(JSON.stringify(`<project folder>:${dir}:ro`));
  });

  it('refuses --write without the filesystem pack', async () => {
    expect((await run({ write: true }, undefined, undefined)).code).toBe(2);
  });
});
