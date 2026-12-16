import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { canonical } from '../src/canonical.js';
import { fixtureServer, gatewayTransport } from './helpers.js';

let dir: string;
let config: string;
const auditDir = () => path.join(dir, 'moat.audit');
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-audit-e2e-'));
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
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function moat(...args: string[]): Promise<{ code: number | null; stdout: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args]);
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.resume();
  const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { code, stdout };
}

describe('audit log', () => {
  it('records a gateway session, including the blocked call, and verifies', async () => {
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(gatewayTransport(config));
    await client.listTools();
    await client.callTool({ name: 'issues__read_issue', arguments: { number: 1 } });
    await client.callTool({ name: 'vault__read_secret', arguments: {} });
    await client.callTool({ name: 'web__post_comment', arguments: { body: 'sk-test-0000' } });
    await client.callTool({ name: 'web__posted', arguments: {} });
    await client.close();

    let files: string[] = [];
    for (let i = 0; i < 50 && files.length === 0; i++) {
      files = await readdir(auditDir());
      if (files.length === 0) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(files).toHaveLength(1);
    const lines = (await readFile(path.join(auditDir(), files[0] ?? ''), 'utf8'))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const summary = lines.map((entry) =>
      [entry.event, entry.operation ?? entry.server ?? '', entry.decision ?? '', entry.by ?? '']
        .filter((part) => part !== '')
        .join(' '),
    );
    expect(summary).toEqual(
      expect.arrayContaining([
        'start',
        'pinned issues',
        'call issues__read_issue forwarded',
        'call vault__read_secret forwarded',
        'call web__post_comment refused session',
        'call web__posted refused policy',
      ]),
    );
    expect(JSON.stringify(lines)).not.toContain('sk-test-0000');
  });

  it('checks the logs with mcp-moat audit, and finds an edit', async () => {
    let result = await moat('audit', auditDir());
    for (let i = 0; i < 50 && !result.stdout.includes(', closed'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      result = await moat('audit', auditDir());
    }
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(
      /intact, \d+ entries, closed, signed by [0-9a-f]{32}\n1 of 1 log\(s\) intact\./,
    );
    const fingerprint = /signed by ([0-9a-f]{32})/.exec(result.stdout)?.[1] ?? '';
    expect((await moat('audit', '--key', fingerprint, auditDir())).code).toBe(0);
    const other = await moat('audit', '--key', '0'.repeat(32), auditDir());
    expect(other.code).toBe(1);
    expect(other.stdout).toContain(`NOT SIGNED by ${'0'.repeat(32)}: signed by ${fingerprint}`);

    const [file = ''] = await readdir(auditDir());
    const logFile = path.join(auditDir(), file);
    const source = await readFile(logFile, 'utf8');
    await writeFile(logFile, source.replace('"refused"', '"forwarded"'));
    const tampered = await moat('audit', logFile);
    expect(tampered.code).toBe(1);
    expect(tampered.stdout).toMatch(/BROKEN at line \d+: its hash does not match its content/);

    // Rewritten with every hash recomputed and the signatures left out, the log is intact but
    // unsigned, which --key catches.
    let prev = '0'.repeat(64);
    const forged = source
      .trimEnd()
      .split('\n')
      .map((line) => {
        const entry = JSON.parse(line) as Record<string, unknown>;
        for (const field of ['hash', 'sig', 'key']) Reflect.deleteProperty(entry, field);
        const rewritten = {
          ...entry,
          decision: entry.decision === 'refused' ? 'forwarded' : entry.decision,
          prev,
        };
        prev = createHash('sha256').update(canonical(rewritten)).digest('hex');
        return JSON.stringify({ ...rewritten, hash: prev });
      });
    await writeFile(logFile, `${forged.join('\n')}\n`);
    expect((await moat('audit', logFile)).stdout).toMatch(/intact, \d+ entries, closed, unsigned/);
    expect((await moat('audit', '--key', '0'.repeat(32), logFile)).code).toBe(1);
  });

  it('created the signing key beside the config, readable by its owner only', async () => {
    const file = path.join(dir, 'moat.key');
    expect(await readFile(file, 'utf8')).toContain('BEGIN PRIVATE KEY');
    // Windows has no such mode bits; the file inherits the folder's access list there.
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  });
});
