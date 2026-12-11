import { readdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { ClientCapabilities } from '@modelcontextprotocol/client';
import {
  everythingServer,
  fixtureServer,
  moatArgs,
  startProcess,
  type Started,
} from './helpers.js';

const TOKEN = 'test-token-0123456789-0123456789-abcdef';
const part = (role: string) => JSON.stringify([...fixtureServer('trifecta-server'), role]);

let dir: string;
const running: Started[] = [];
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-http-'));
});
afterAll(async () => {
  await Promise.all(running.map((started) => started.stop()));
  await rm(dir, { recursive: true, force: true });
});

async function writePolicy(yaml: string): Promise<string> {
  const file = path.join(dir, `moat-${String(Math.random()).slice(2)}.yaml`);
  await writeFile(file, yaml);
  return file;
}

async function track(started: Promise<Started>): Promise<Started> {
  const process = await started;
  running.push(process);
  return process;
}

/** The trifecta fixture as a remote server, requiring a bearer token. */
async function remoteFixture(role: string, token = 'remote-secret'): Promise<string> {
  const started = await track(
    startProcess([...fixtureServer('trifecta-server').slice(1), role, 'http'], /listening (\d+)/, {
      ...process.env,
      FIXTURE_TOKEN: token,
    }),
  );
  return `http://127.0.0.1:${started.match[1] ?? ''}/mcp`;
}

/** mcp-moat with --listen on a free port; resolves with the URL it serves. */
async function listeningMoat(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Started> {
  const separator = args.indexOf('--');
  const own = separator === -1 ? args : args.slice(0, separator);
  const rest = separator === -1 ? [] : args.slice(separator);
  return track(
    startProcess(moatArgs([...own, '--listen', '127.0.0.1:0', ...rest]), /listening on (\S+)/, {
      ...process.env,
      MCP_MOAT_TOKEN: TOKEN,
      ...env,
    }),
  );
}

async function httpClient(
  url: string,
  capabilities: ClientCapabilities = {},
  answer: 'accept' | 'decline' = 'accept',
) {
  const client = new Client({ name: 'moat-http-test', version: '0.0.0' }, { capabilities });
  const questions: string[] = [];
  if (capabilities.elicitation) {
    client.setRequestHandler('elicitation/create', (request) => {
      questions.push(request.params.message);
      return { action: answer };
    });
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    JSON.stringify(await client.callTool({ name, arguments: args }));
  return { client, call, questions };
}

/** A plain HTTP request, which unlike fetch may set any Host header. */
function raw(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: options.method ?? 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...options.headers,
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end(options.body === undefined ? undefined : JSON.stringify(options.body));
  });
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0' },
  },
};

const trifectaPolicy = (mode: string, servers: Record<string, string>) => `
session: { trifecta: ${mode} }
servers:
  issues:
    ${servers.issues ?? `command: ${part('issues')}`}
    tools:
      read_issue: { labels: [untrusted] }
      slow_count: allow
  vault:
    ${servers.vault ?? `command: ${part('vault')}`}
    tools:
      read_secret: { labels: [private] }
  web:
    ${servers.web ?? `command: ${part('web')}`}
    tools:
      post_comment: { labels: [egress] }
      posted: allow
`;

describe('remote servers over Streamable HTTP', () => {
  it('proxies a remote server, sending headers filled from the environment', async () => {
    const url = await remoteFixture('all');
    const config = await writePolicy(`
servers:
  remote:
    url: ${url}
    headers: { Authorization: "Bearer \${REMOTE_TOKEN}" }
    tools: { read_issue: allow }
`);
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: moatArgs(['--config', config, '--server', 'remote']),
        env: { ...(process.env as Record<string, string>), REMOTE_TOKEN: 'remote-secret' },
        stderr: 'pipe',
      }),
    );
    try {
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['read_issue']);
      const result = await client.callTool({ name: 'read_issue', arguments: { number: 7 } });
      expect(JSON.stringify(result)).toContain('Issue #7');
    } finally {
      await client.close();
    }
  });

  it('answers the client when the remote server refuses, instead of leaving it waiting', async () => {
    const url = await remoteFixture('all');
    const config = await writePolicy(`
servers:
  remote:
    url: ${url}
    headers: { Authorization: "Bearer wrong" }
`);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: moatArgs(['--config', config, '--server', 'remote']),
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await expect(client.connect(transport)).rejects.toThrow(/could not deliver/);
    await client.close();
    // The header values are secrets; only the failure is logged.
    expect(stderr).not.toContain('wrong');
  });

  it('tracks one session across local and remote servers in gateway mode', async () => {
    const config = await writePolicy(
      trifectaPolicy('block', {
        vault: `url: ${await remoteFixture('vault', 'vault-token')}
    headers: { Authorization: "Bearer vault-token" }`,
      }),
    );
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: moatArgs(['--config', config]),
        stderr: 'pipe',
      }),
    );
    try {
      const call = async (name: string, args: Record<string, unknown> = {}) =>
        JSON.stringify(await client.callTool({ name, arguments: args }));
      await call('issues__read_issue', { number: 1 });
      expect(await call('vault__read_secret')).toContain('sk-test-0000');
      expect(await call('web__post_comment', { body: 'sk-test-0000' })).toContain(
        'Blocked by mcp-moat',
      );
    } finally {
      await client.close();
    }
  });

  it('reaches the reference everything server over HTTP', async () => {
    const port = await freePort();
    const everything = await track(
      startProcess([...everythingServer().slice(1, 2), 'streamableHttp'], /listening/i, {
        ...process.env,
        PORT: String(port),
      }),
    );
    expect(everything.output()).toContain(String(port));
    const config = await writePolicy(`
servers:
  everything:
    url: http://127.0.0.1:${String(port)}/mcp
    tools: { echo: allow }
`);
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: moatArgs(['--config', config]),
        stderr: 'pipe',
      }),
    );
    try {
      const result = await client.callTool({
        name: 'everything__echo',
        arguments: { message: 'over http' },
      });
      expect(result.content).toEqual([{ type: 'text', text: 'Echo: over http' }]);
    } finally {
      await client.close();
    }
  });
});

describe('serving clients over Streamable HTTP', () => {
  it('refuses requests without the token, from other hosts or pages, and stray sessions', async () => {
    const moat = await listeningMoat(['--', ...everythingServer()]);
    const url = moat.match[1] ?? '';
    const auth = { Authorization: `Bearer ${TOKEN}` };
    expect(await raw(url, { body: initialize })).toBe(401);
    expect(await raw(url, { body: initialize, headers: { Authorization: 'Bearer nope' } })).toBe(
      401,
    );
    expect(await raw(url, { body: initialize, headers: { ...auth, Host: 'evil.example' } })).toBe(
      403,
    );
    expect(
      await raw(url, { body: initialize, headers: { ...auth, Origin: 'https://evil.example' } }),
    ).toBe(403);
    const list = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
    expect(await raw(url, { body: list, headers: auth })).toBe(400);
    expect(await raw(url, { body: list, headers: { ...auth, 'Mcp-Session-Id': 'made-up' } })).toBe(
      404,
    );
    expect(await raw(url.replace('/mcp', '/other'), { body: initialize, headers: auth })).toBe(404);
    expect(moat.output()).not.toContain(TOKEN);
  });

  it('gives each client its own session, with its own audit log', async () => {
    const config = await writePolicy(trifectaPolicy('block', {}));
    const moat = await listeningMoat(['--config', config]);
    const url = moat.match[1] ?? '';
    const first = await httpClient(url);
    const second = await httpClient(url);
    try {
      await first.call('issues__read_issue', { number: 1 });
      await first.call('vault__read_secret');
      expect(await first.call('web__post_comment', { body: 'sk-test-0000' })).toContain(
        'Blocked by mcp-moat',
      );
      // The second client has read nothing, so its own session may post.
      expect(await second.call('web__post_comment', { body: 'hello' })).toContain('posted');
    } finally {
      await first.client.close();
      await second.client.close();
    }
    const logs = await readdir(config.replace(/\.yaml$/, '.audit'));
    expect(logs.filter((name) => name.endsWith('.jsonl'))).toHaveLength(2);
  });

  it.each([
    ['proxy', ['--server', 'all']],
    ['gateway', []],
  ])('asks the user in ask mode, in %s mode', async (mode, extra) => {
    const config = await writePolicy(
      mode === 'proxy'
        ? `
session: { trifecta: ask }
servers:
  all:
    command: ${part('all')}
    tools:
      read_issue: { labels: [untrusted] }
      read_secret: { labels: [private] }
      post_comment: { labels: [egress] }
`
        : trifectaPolicy('ask', {}),
    );
    const moat = await listeningMoat(['--config', config, ...extra]);
    const session = await httpClient(moat.match[1] ?? '', { elicitation: {} }, 'accept');
    const name = (tool: string, server: string) => (mode === 'proxy' ? tool : `${server}__${tool}`);
    try {
      await session.call(name('read_issue', 'issues'), { number: 1 });
      await session.call(name('read_secret', 'vault'));
      expect(await session.call(name('post_comment', 'web'), { body: 'hi' })).toContain('posted');
      expect(session.questions).toHaveLength(1);
    } finally {
      await session.client.close();
    }
  });

  it('relays progress to the call it belongs to', async () => {
    const moat = await listeningMoat(['--', ...fixtureServer('trifecta-server'), 'issues']);
    const session = await httpClient(moat.match[1] ?? '');
    try {
      const progress: number[] = [];
      await session.client.callTool(
        { name: 'slow_count', arguments: {} },
        { onprogress: ({ progress: value }) => progress.push(value) },
      );
      expect(progress).toEqual([1, 2, 3]);
    } finally {
      await session.client.close();
    }
  });

  it('keeps its token from the servers it starts', async () => {
    const moat = await listeningMoat(['--', ...everythingServer()]);
    const session = await httpClient(moat.match[1] ?? '');
    try {
      const env = await session.call('get-env');
      expect(env).toContain('PATH');
      expect(env).not.toContain('MCP_MOAT_TOKEN');
    } finally {
      await session.client.close();
    }
  });

  it('refuses an address off this machine and a short or missing token', async () => {
    const run = (listen: string, token: string | undefined) =>
      startProcess(
        moatArgs(['--listen', listen, '--', ...everythingServer()]),
        /listening on/,
        token === undefined
          ? { ...process.env, MCP_MOAT_TOKEN: '' }
          : { ...process.env, MCP_MOAT_TOKEN: token },
      ).then(
        () => 'started',
        (error: unknown) => String(error),
      );
    expect(await run('0.0.0.0:0', TOKEN)).toMatch(/loopback/);
    expect(await run('127.0.0.1:0', 'short')).toMatch(/at least 32/);
    expect(await run('127.0.0.1:0', undefined)).toMatch(/MCP_MOAT_TOKEN/);
  });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}
