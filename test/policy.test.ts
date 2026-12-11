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
