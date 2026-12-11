import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { everythingServer, proxiedTransport, RawSession } from './helpers.js';

let dir: string;
let posixDir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-e2e-'));
  posixDir = dir.replaceAll('\\', '/');
  await mkdir(path.join(dir, 'allowed'));
  await writeFile(path.join(dir, 'allowed', 'note.txt'), 'public note');
  await writeFile(path.join(dir, 'secret.txt'), 'top secret');

  const filesystemServer = [
    process.execPath,
    path.resolve('node_modules/@modelcontextprotocol/server-filesystem/dist/index.js'),
    // The server itself may read the whole temp dir; only the policy narrows it to allowed/.
    dir,
  ];
  await writeFile(
    path.join(dir, 'moat.yaml'),
    `
servers:
  everything:
    tools:
      echo: allow
  files:
    command: ${JSON.stringify(filesystemServer)}
    tools:
      read_text_file: { labels: [private], args: { path: "${posixDir}/allowed/**" } }
      read_multiple_files: { args: { paths: "${posixDir}/allowed/**" } }
      write_file: deny
`,
  );
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const textOf = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.stringify(result.content);

describe('policy with server-everything', () => {
  let client: Client;
  beforeAll(async () => {
    client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      proxiedTransport(
        ['--config', path.join(dir, 'moat.yaml'), '--server', 'everything'],
        everythingServer(),
      ),
    );
  });
  afterAll(async () => {
    await client.close();
  });

  it('lists only the allowed tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['echo']);
  });

  it('forwards an allowed call', async () => {
    const result = await client.callTool({ name: 'echo', arguments: { message: 'ok' } });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('ok');
  });

  it('refuses a hidden tool even when the client calls it anyway', async () => {
    const result = await client.callTool({ name: 'get-sum', arguments: { a: 1, b: 2 } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Blocked by mcp-moat: tool \\"get-sum\\" is not allowed');
  });
});

describe('policy with server-filesystem', () => {
  let client: Client;
  beforeAll(async () => {
    client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      proxiedTransport(['--config', path.join(dir, 'moat.yaml'), '--server', 'files'], []),
    );
  });
  afterAll(async () => {
    await client.close();
  });

  it('reads a file inside the allowed path', async () => {
    const result = await client.callTool({
      name: 'read_text_file',
      arguments: { path: path.join(dir, 'allowed', 'note.txt') },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('public note');
  });

  it('blocks traversal out of the allowed path that the server itself would permit', async () => {
    const result = await client.callTool({
      name: 'read_text_file',
      arguments: { path: `${dir}/allowed/../secret.txt` },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('top secret');
  });

  it('blocks a batch read when one path is outside', async () => {
    const result = await client.callTool({
      name: 'read_multiple_files',
      arguments: {
        paths: [path.join(dir, 'allowed', 'note.txt'), path.join(dir, 'secret.txt')],
      },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('top secret');
  });

  it('hides denied and unlisted tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['read_multiple_files', 'read_text_file']);
  });
});

describe('server-filesystem without a policy (control)', () => {
  it('does read the secret, so the blocks above come from mcp-moat', async () => {
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      proxiedTransport(
        [],
        [
          process.execPath,
          'node_modules/@modelcontextprotocol/server-filesystem/dist/index.js',
          dir,
        ],
      ),
    );
    const result = await client.callTool({
      name: 'read_text_file',
      arguments: { path: `${dir}/allowed/../secret.txt` },
    });
    await client.close();
    expect(textOf(result)).toContain('top secret');
  });
});

describe('policy configuration errors', () => {
  const sessions: RawSession[] = [];
  afterEach(() => {
    for (const session of sessions.splice(0)) session.child.kill();
  });

  it('exits 2 with a message for an unknown server name', async () => {
    const session = new RawSession(
      ['--config', path.join(dir, 'moat.yaml'), '--server', 'nope'],
      [],
    );
    sessions.push(session);
    expect(await session.exited).toBe(2);
    expect(session.stderr).toContain('no server named "nope"');
  });

  it('exits 2 for a missing config file', async () => {
    const session = new RawSession(
      ['--config', path.join(dir, 'missing.yaml'), '--server', 'files'],
      [],
    );
    sessions.push(session);
    expect(await session.exited).toBe(2);
    expect(session.stderr).toContain('cannot read');
  });
});
