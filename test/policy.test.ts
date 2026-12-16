import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { compilePolicy } from '../src/policy.js';

const policyFor = (yaml: string) => {
  const server = parseConfig(yaml).servers.s;
  if (!server) throw new Error('fixture config has no server "s"');
  return compilePolicy(server);
};

// Forward slashes keep the YAML valid on Windows, where tmpdir() contains backslashes.
const root = path.join(tmpdir(), 'moat-policy').replaceAll('\\', '/');

describe('tool allow and deny', () => {
  it('denies unlisted tools by default', () => {
    const policy = policyFor('servers: { s: { tools: { a: allow } } }');
    expect(policy.exposesTool('a')).toBe(true);
    expect(policy.exposesTool('b')).toBe(false);
    expect(policy.checkCall('b', {})).toEqual({
      allowed: false,
      reason: 'tool "b" is not allowed by policy',
    });
  });

  it('allows unlisted tools when asked, but still honours deny', () => {
    const policy = policyFor('servers: { s: { unlisted: allow, tools: { bad: deny } } }');
    expect(policy.checkCall('anything', {})).toEqual({ allowed: true });
    expect(policy.checkCall('bad', {}).allowed).toBe(false);
  });

  it('treats a rule object as allowed', () => {
    const policy = policyFor('servers: { s: { tools: { t: { labels: [untrusted] } } } }');
    expect(policy.checkCall('t', {})).toEqual({ allowed: true });
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'does not mistake the prototype key %s for a configured tool',
    (name) => {
      const policy = policyFor('servers: { s: { tools: { a: allow } } }');
      expect(policy.exposesTool(name)).toBe(false);
    },
  );
});

describe('argument rules', () => {
  const policy = policyFor(`
servers:
  s:
    tools:
      create_issue: { args: { repo: ["myorg/*", "me/notes"] } }
      read: { args: { path: "${root}/allowed/**" } }
      read_many: { args: { paths: "${root}/allowed/**" } }
      home: { args: { path: "~/projects/**" } }
`);

  it('matches plain globs', () => {
    expect(policy.checkCall('create_issue', { repo: 'myorg/api' }).allowed).toBe(true);
    expect(policy.checkCall('create_issue', { repo: 'me/notes' }).allowed).toBe(true);
    expect(policy.checkCall('create_issue', { repo: 'attacker/leak' }).allowed).toBe(false);
    expect(policy.checkCall('create_issue', { repo: 'myorg/a/b' }).allowed).toBe(false);
  });

  it('allows paths inside the pattern, dotfiles included', () => {
    expect(policy.checkCall('read', { path: `${root}/allowed/a.txt` }).allowed).toBe(true);
    expect(policy.checkCall('read', { path: `${root}/allowed/sub/.env` }).allowed).toBe(true);
  });

  it('judges a path after resolving "..", not as written', () => {
    expect(policy.checkCall('read', { path: `${root}/allowed/../secret.txt` }).allowed).toBe(false);
    expect(policy.checkCall('read', { path: `${root}/allowed/../allowed/ok.txt` }).allowed).toBe(
      true,
    );
  });

  it('resolves a relative path against the working directory, not the pattern', () => {
    // The server inherits the proxy's working directory (the repository root in tests), so
    // "allowed/a.txt" is not under the pattern's root.
    expect(policy.checkCall('read', { path: 'allowed/a.txt' }).allowed).toBe(false);
  });

  it('expands ~ in patterns and values', () => {
    const inside = path.join(homedir(), 'projects', 'x.txt');
    expect(policy.checkCall('home', { path: inside }).allowed).toBe(true);
    expect(policy.checkCall('home', { path: '~/projects/x.txt' }).allowed).toBe(true);
    expect(policy.checkCall('home', { path: '~/.ssh/id_rsa' }).allowed).toBe(false);
  });

  it('checks every element of an array argument', () => {
    const ok = `${root}/allowed/a`;
    expect(policy.checkCall('read_many', { paths: [ok, ok] }).allowed).toBe(true);
    expect(policy.checkCall('read_many', { paths: [ok, `${root}/other`] }).allowed).toBe(false);
  });

  it.each([
    ['missing', {}],
    ['a number', { path: 42 }],
    ['an object', { path: { toString: 'x' } }],
    ['null', { path: null }],
    ['an array with a non-string', { path: ['a', 1] }],
  ])('fails closed when the argument is %s', (_, args) => {
    expect(policy.checkCall('read', args).allowed).toBe(false);
  });

  it('leaves arguments without a rule alone', () => {
    expect(
      policy.checkCall('read', { path: `${root}/allowed/a`, encoding: { anything: true } }).allowed,
    ).toBe(true);
  });
});

describe('protected places', () => {
  const policy = policyFor(`
servers:
  s:
    tools:
      write_file: { args: { path: "${root}/project/**" } }
      editFile: { args: { path: ["${root}/project/**", "${root}/project/.vscode/**"] } }
      read_file: { args: { path: "${root}/project/**" } }
      save_note: { writes: false, args: { path: "${root}/project/**" } }
      sync: { writes: true, args: { path: "${root}/project/**" } }
      write_home: { args: { path: "~/**" } }
`);
  const inProject = (rest: string) => `${root}/project/${rest}`;

  it.each([
    ['.git/hooks/pre-commit', '.git'],
    ['.git/config', '.git'],
    ['.claude/settings.json', '.claude'],
    ['.mcp.json', '.mcp.json'],
    ['CLAUDE.md', 'CLAUDE.md'],
    ['packages/web/AGENTS.md', 'AGENTS.md'],
    ['.vscode/tasks.json', '.vscode'],
    ['.github/workflows/ci.yml', '.github/workflows'],
    ['.husky/pre-push', '.husky'],
    ['.devcontainer/devcontainer.json', '.devcontainer'],
    ['.envrc', '.envrc'],
  ])('refuses a write to %s through a wildcard', (file, place) => {
    const decision = policy.checkCall('write_file', { path: inProject(file) });
    expect(decision).toEqual({
      allowed: false,
      reason:
        `argument "path" of "write_file" writes to ${place}, where a file can run code or ` +
        `change an agent's settings; a pattern has to name ${place} to allow it`,
    });
  });

  it('ignores case, as Windows and macOS file systems do', () => {
    expect(policy.checkCall('write_file', { path: inProject('.GIT/hooks/x') }).allowed).toBe(false);
    expect(policy.checkCall('write_file', { path: inProject('claude.md') }).allowed).toBe(false);
  });

  it('still allows ordinary files, dotfiles and look-alike names', () => {
    for (const file of ['src/a.ts', '.env', '.github/ISSUE_TEMPLATE/bug.md', 'docs/git/x.md']) {
      expect(policy.checkCall('write_file', { path: inProject(file) })).toEqual({ allowed: true });
    }
  });

  it('allows a protected place that a pattern names', () => {
    expect(policy.checkCall('editFile', { path: inProject('.vscode/tasks.json') }).allowed).toBe(
      true,
    );
    expect(policy.checkCall('editFile', { path: inProject('.git/config') }).allowed).toBe(false);
  });

  it('leaves reads alone', () => {
    expect(policy.checkCall('read_file', { path: inProject('.git/config') }).allowed).toBe(true);
    expect(policy.checkCall('read_file', { path: inProject('CLAUDE.md') }).allowed).toBe(true);
  });

  it('follows writes: false and writes: true over the name', () => {
    expect(policy.checkCall('save_note', { path: inProject('.git/x') }).allowed).toBe(true);
    expect(policy.checkCall('sync', { path: inProject('.git/x') }).allowed).toBe(false);
  });

  it('protects login scripts and keys under a home-wide rule', () => {
    expect(policy.checkCall('write_home', { path: '~/.ssh/authorized_keys' }).allowed).toBe(false);
    expect(policy.checkCall('write_home', { path: '~/.bashrc' }).allowed).toBe(false);
    expect(policy.checkCall('write_home', { path: '~/notes/today.md' }).allowed).toBe(true);
  });

  it('still says "outside" for a path no pattern covers', () => {
    expect(policy.checkCall('write_file', { path: `${root}/elsewhere/.git/x` })).toEqual({
      allowed: false,
      reason: 'argument "path" of "write_file" is outside what the policy allows',
    });
  });
});

describe('labels and content rules', () => {
  const policy = policyFor(`
servers:
  s:
    labels: [untrusted]
    tools:
      read: { labels: [private] }
      plain: allow
    resources: { labels: [private] }
    prompts: allow
`);

  it('adds the server labels to each tool', () => {
    expect([...policy.labelsOf('read')].sort()).toEqual(['private', 'untrusted']);
    expect([...policy.labelsOf('plain')]).toEqual(['untrusted']);
  });

  it('gives resources and prompts the server labels plus their own', () => {
    expect(policy.content('resources').exposed).toBe(true);
    expect([...policy.content('resources').labels].sort()).toEqual(['private', 'untrusted']);
    expect([...policy.content('prompts').labels]).toEqual(['untrusted']);
  });

  it('turns off resources, prompts and sampling unless allowed', () => {
    const bare = policyFor('servers: { s: {} }');
    expect(bare.content('resources').exposed).toBe(false);
    expect(bare.content('prompts').exposed).toBe(false);
    expect(bare.allowsSampling).toBe(false);
  });

  it("trusts a server's descriptions unless told not to", () => {
    expect(policyFor('servers: { s: {} }').untrustedDescriptions).toBe(false);
    expect(policyFor('servers: { s: { descriptions: untrusted } }').untrustedDescriptions).toBe(
      true,
    );
  });
});
