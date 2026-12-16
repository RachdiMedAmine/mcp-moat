import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { compilePolicy, type ServerPolicy } from '../src/policy.js';
import { realPath } from '../src/real-path.js';

// Junctions need no special rights on Windows; links to files do, so those tests may be skipped.
const linkFolder = (target: string, link: string) => {
  symlinkSync(target, link, 'junction');
};
let canLinkFiles = true;

let dir: string;
let policy: ServerPolicy;
const p = (...parts: string[]) => path.join(dir, ...parts);
const posix = (file: string) => file.replaceAll('\\', '/');

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'moat-real-'));
  mkdirSync(p('project', 'src'), { recursive: true });
  mkdirSync(p('project', '.git', 'hooks'), { recursive: true });
  mkdirSync(p('outside'));
  writeFileSync(p('outside', 'secret.txt'), 'secret');
  linkFolder(p('outside'), p('project', 'escape'));
  linkFolder(p('project', 'src'), p('project', 'inner'));
  linkFolder(p('project', '.git', 'hooks'), p('project', 'docs'));
  linkFolder(p('project'), p('alias'));
  try {
    symlinkSync(p('outside', 'new.txt'), p('project', 'dangling.txt'), 'file');
  } catch {
    canLinkFiles = false;
  }
  const root = posix(p('project'));
  const server = parseConfig(`
servers:
  s:
    tools:
      read_file: { args: { path: "${root}/**" } }
      write_file: { args: { path: "${root}/**" } }
      via_alias: { args: { path: "${posix(p('alias'))}/**" } }
`).servers.s;
  if (!server) throw new Error('no server');
  policy = compilePolicy(server);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('path rules on the real path', () => {
  it('refuses a path that a link inside the folder leads out of it', () => {
    expect(policy.checkCall('read_file', { path: p('project', 'escape', 'secret.txt') })).toEqual({
      allowed: false,
      reason: 'argument "path" of "read_file" is outside what the policy allows',
    });
  });

  it('allows a link that stays inside the folder', () => {
    expect(policy.checkCall('read_file', { path: p('project', 'inner', 'a.ts') }).allowed).toBe(
      true,
    );
  });

  it('applies ".." after the link before it, where the system does', () => {
    // On Linux and macOS, escape/.. is the folder that holds "outside", so the path leads to the
    // secret. Windows applies ".." before following links, so it names project/outside.
    const value = `${p('project', 'escape')}${path.sep}..${path.sep}outside${path.sep}secret.txt`;
    expect(policy.checkCall('read_file', { path: value }).allowed).toBe(
      process.platform === 'win32',
    );
  });

  it('also judges the path as written, for servers that clean it up themselves', () => {
    // inner is project/src, so inner/../../outside really is project/outside, but a server that
    // collapses ".." first opens the folder that holds the project.
    const value = `${p('project', 'inner')}${path.sep}..${path.sep}..${path.sep}outside`;
    expect(policy.checkCall('read_file', { path: value }).allowed).toBe(false);
  });

  it('allows a file that does not exist yet, judged by its folder', () => {
    expect(policy.checkCall('write_file', { path: p('project', 'src', 'new', 'b.ts') })).toEqual({
      allowed: true,
    });
    expect(policy.checkCall('write_file', { path: p('project', 'escape', 'new.ts') }).allowed).toBe(
      false,
    );
  });

  it('follows a pattern whose own folder is a link', () => {
    expect(policy.checkCall('via_alias', { path: p('alias', 'src', 'a.ts') }).allowed).toBe(true);
    expect(policy.checkCall('via_alias', { path: p('alias', 'escape', 'x') }).allowed).toBe(false);
  });

  it('keeps a write out of a protected place reached through a link', () => {
    const decision = policy.checkCall('write_file', { path: p('project', 'docs', 'pre-commit') });
    expect(decision).toEqual({
      allowed: false,
      reason: expect.stringContaining('writes to .git,') as string,
    });
  });

  it('follows a link to a file that does not exist yet', (context) => {
    if (!canLinkFiles) context.skip();
    expect(policy.checkCall('write_file', { path: p('project', 'dangling.txt') }).allowed).toBe(
      false,
    );
  });
});

describe('a pattern at the root of a drive', () => {
  it('covers every path on it', () => {
    // The drive the test folder is on: "C:/**" on Windows, where "/**" would mean the drive of
    // the working directory, which may be another one; "/**" elsewhere.
    const pattern = `${posix(path.parse(dir).root)}**`;
    const server = parseConfig(
      `servers: { s: { tools: { write_file: { args: { path: "${pattern}" } } } } }`,
    ).servers.s;
    if (!server) throw new Error('no server');
    const rootPolicy = compilePolicy(server);
    expect(rootPolicy.checkCall('write_file', { path: p('project', 'src', 'x.ts') })).toEqual({
      allowed: true,
    });
    expect(
      rootPolicy.checkCall('write_file', { path: path.join(path.parse(dir).root, 'a.txt') }),
    ).toEqual({
      allowed: true,
    });
  });
});

describe('realPath', () => {
  it('reports links that loop', (context) => {
    try {
      symlinkSync(p('loop-b'), p('loop-a'), 'file');
      symlinkSync(p('loop-a'), p('loop-b'), 'file');
    } catch {
      context.skip();
    }
    expect(() => realPath(p('loop-a', 'x'))).toThrow();
  });

  it('keeps a path that exists nowhere as written', () => {
    const missing = path.join(path.parse(dir).root, 'no-such-folder-moat', 'a', 'b.txt');
    expect(realPath(missing)).toBe(missing);
  });
});
