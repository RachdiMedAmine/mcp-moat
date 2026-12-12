import { spawn } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { fixtureServer, gatewayTransport, moatArgs } from './helpers.js';

let dir: string;
let config: string;
const auditDir = () => path.join(dir, 'moat.audit');
let blockedSession: string;

async function moat(...args: string[]) {
  const child = spawn(process.execPath, moatArgs(args));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { code, stdout, stderr, lines: stdout.trimEnd().split('\n').filter(Boolean) };
}

async function session(calls: [string, Record<string, unknown>][]) {
  const client = new Client({ name: 'moat-test', version: '0.0.0' });
  await client.connect(gatewayTransport(config));
  for (const [name, args] of calls) await client.callTool({ name, arguments: args });
  await client.close();
}

/** Waits until the given number of logs have their end entry. */
async function closedLogs(count: number): Promise<string[]> {
  for (let i = 0; i < 100; i++) {
    const files = (await readdir(auditDir()).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
    const ended = await Promise.all(
      files.map(async (f) => (await readFile(path.join(auditDir(), f), 'utf8')).includes('"end"')),
    );
    if (files.length === count && ended.every(Boolean)) return files;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the sessions did not close their logs');
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-logs-e2e-'));
  config = path.join(dir, 'moat.yaml');
  const part = (role: string) => JSON.stringify([...fixtureServer('trifecta-server'), role]);
  await writeFile(
    config,
    `servers:
  issues:
    command: ${part('issues')}
    tools: { read_issue: { labels: [untrusted] } }
  vault:
    command: ${part('vault')}
    tools: { read_secret: { labels: [private] } }
  web:
    command: ${part('web')}
    tools: { post_comment: { labels: [egress] } }
`,
  );
  // Two real gateway sessions: one walks into the trifecta, the other only posts.
  await session([
    ['issues__read_issue', { number: 1 }],
    ['vault__read_secret', {}],
    ['web__post_comment', { body: 'sk-test-0000' }],
    ['web__posted', {}],
  ]);
  const [first] = await closedLogs(1);
  blockedSession = /-([0-9a-f]{16})\.jsonl$/.exec(first ?? '')?.[1] ?? '';
  await session([['web__post_comment', { body: 'hello' }]]);
  await closedLogs(2);
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('mcp-moat logs', () => {
  it('shows every session, oldest first, verifying each log', async () => {
    const { code, lines } = await moat('logs', '--config', config);
    expect(code).toBe(0);
    const calls = lines.filter((line) => / {2}(forwarded|refused) /.test(line));
    expect(calls.map((line) => line.replace(/^\S+ {2}\S+ {2}/, '').replace(/:.*/, ''))).toEqual([
      'forwarded  issues  issues__read_issue',
      'forwarded  vault  vault__read_secret',
      'refused    web  web__post_comment by session',
      'refused    web  web__posted by policy',
      'forwarded  web  web__post_comment',
    ]);
    expect(lines.filter((line) => line.includes('  start  '))).toHaveLength(2);
    const times = lines.map((line) => line.split('  ')[0] ?? '');
    expect([...times].sort()).toEqual(times);
  });

  it('filters by decision, server and session', async () => {
    const refused = await moat('logs', '--config', config, '--decision', 'refused');
    expect(refused.lines).toHaveLength(2);
    expect(refused.lines.every((line) => line.includes('  refused  '))).toBe(true);

    const vault = await moat('logs', '--config', config, '--server', 'vault', '--event', 'call');
    expect(vault.lines).toHaveLength(1);
    expect(vault.lines[0]).toContain('vault__read_secret');

    const one = await moat('logs', auditDir(), '--session', blockedSession.slice(0, 6));
    expect(one.lines.length).toBeGreaterThan(4);
    expect(one.lines.every((line) => line.includes(blockedSession.slice(0, 8)))).toBe(true);
    expect(one.stdout).not.toContain('hello');
  });

  it('filters by time, and says so when nothing matches', async () => {
    expect((await moat('logs', '--config', config, '--since', '1h')).lines.length).toBeGreaterThan(
      8,
    );
    const none = await moat('logs', '--config', config, '--until', '2000-01-01');
    expect(none.code).toBe(0);
    expect(none.stdout).toBe('');
    expect(none.stderr).toContain('no entries match');
    const bad = await moat('logs', '--config', config, '--since', 'yesterday');
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('is not a time');
  });

  it('prints the entries as stored with --json, digests and all', async () => {
    const { code, lines } = await moat('logs', '--config', config, '--event', 'call', '--json');
    expect(code).toBe(0);
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries).toHaveLength(5);
    expect(entries.every((entry) => typeof entry.hash === 'string')).toBe(true);
    expect(entries.find((entry) => entry.decision === 'refused')?.args).toMatch(/^sha256:/);
    expect(lines.join('\n')).not.toContain('sk-test-0000');
  });

  it('leaves out what follows a break in a log, and exits with 1', async () => {
    const copy = path.join(dir, 'tampered');
    await cp(auditDir(), copy, { recursive: true });
    const name = (await readdir(copy)).find((f) => f.includes(blockedSession)) ?? '';
    const file = path.join(copy, name);
    // Turn the refusal into a forward, as someone covering their tracks might.
    const source = await readFile(file, 'utf8');
    await writeFile(
      file,
      source.replace('"decision":"refused","by":"session"', '"decision":"forwarded"'),
    );

    const { code, stdout, stderr } = await moat('logs', copy);
    expect(code).toBe(1);
    expect(stderr).toMatch(/BROKEN at line \d+: its hash does not match/);
    expect(stdout).toContain('vault__read_secret');
    expect(stdout).not.toContain('web__posted');
    // The other session's log is intact and still shown.
    expect(stdout).toMatch(/forwarded {2}web {2}web__post_comment/);
  });
});
