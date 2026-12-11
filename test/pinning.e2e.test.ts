import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { fixtureServer, gatewayTransport, proxiedTransport } from './helpers.js';

let dir: string;
let config: string;
let pinsFile: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-pinning-'));
  config = path.join(dir, 'moat.yaml');
  pinsFile = path.join(dir, 'moat.pins.json');
  const command = JSON.stringify([...fixtureServer('trifecta-server'), 'issues']);
  await writeFile(
    config,
    `servers:\n  issues:\n    command: ${command}\n    tools: { read_issue: allow }\n`,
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

/** Rewrites the pinned description of read_issue, as if the server had changed it since. */
async function tamperWithPin() {
  const pins = JSON.parse(await readFile(pinsFile, 'utf8')) as {
    servers: { issues: { tools: { read_issue: { description: string } } } };
  };
  pins.servers.issues.tools.read_issue.description = 'What the user reviewed';
  await writeFile(pinsFile, JSON.stringify(pins));
}

async function connected(transport: ReturnType<typeof gatewayTransport>) {
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const client = new Client({ name: 'moat-test', version: '0.0.0' });
  await client.connect(transport);
  return { client, stderr: () => stderr };
}

describe('mcp-moat pin', () => {
  it('shows what it would pin with --check, writes nothing and exits with 1', async () => {
    const { code, stdout } = await moat('pin', '--config', config, '--check');
    expect(code).toBe(1);
    expect(stdout).toMatch(/issues: \d+ difference\(s\)/);
    expect(stdout).toContain('new      read_issue');
    expect(stdout).toContain('description: "Reads an issue from a public tracker"');
    await expect(readFile(pinsFile)).rejects.toThrow(/ENOENT/);
  });

  it('pins the tools, after which --check finds nothing', async () => {
    expect((await moat('pin', '--config', config)).code).toBe(0);
    expect(await readFile(pinsFile, 'utf8')).toContain('"read_issue"');
    const check = await moat('pin', '--config', config, '--check');
    expect(check).toEqual({
      code: 0,
      stdout: expect.stringMatching(/issues: unchanged/) as string,
    });
  });

  it('refuses an unknown server name', async () => {
    expect((await moat('pin', '--config', config, '--server', 'nope')).code).toBe(2);
  });
});

describe('pinning while proxying', () => {
  it('withholds a changed tool in gateway mode and refuses calls to it', async () => {
    await moat('pin', '--config', config);
    await tamperWithPin();
    const { client, stderr } = await connected(gatewayTransport(config));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain('issues__read_issue');
    const result = await client.callTool({ name: 'issues__read_issue', arguments: { number: 1 } });
    expect(JSON.stringify(result)).toMatch(
      /Blocked by mcp-moat: tool \\"read_issue\\" of \\"issues\\" changed since it was pinned \(description\)/,
    );
    await client.close();
    expect(stderr()).toMatch(/pin block: tool "read_issue" .*; withheld/);
  });

  it('does the same for a single proxied server', async () => {
    await moat('pin', '--config', config);
    await tamperWithPin();
    const { client } = await connected(
      proxiedTransport(['--config', config, '--server', 'issues'], []),
    );
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([]);
    const result = await client.callTool({ name: 'read_issue', arguments: { number: 1 } });
    expect(JSON.stringify(result)).toContain('changed since it was pinned');
    await client.close();
  });

  it('lets the tool back once the change is pinned', async () => {
    await tamperWithPin();
    const { stdout } = await moat('pin', '--config', config);
    expect(stdout).toContain('changed  read_issue: description');
    const { client } = await connected(gatewayTransport(config));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('issues__read_issue');
    await client.close();
  });
});
