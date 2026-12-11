import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { everythingServer, fixtureServer, proxiedTransport, RawSession } from './helpers.js';

describe('stdio proxy with a real MCP server', () => {
  let client: Client | undefined;
  afterEach(async () => {
    await client?.close();
    client = undefined;
  });

  it('runs a full session with server-everything', async () => {
    client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(proxiedTransport([], everythingServer()));

    expect(client.getServerVersion()?.name).toBeTruthy();

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['echo', 'get-sum']));

    const echoed = await client.callTool({ name: 'echo', arguments: { message: 'through moat' } });
    expect(JSON.stringify(echoed.content)).toContain('through moat');

    const sum = await client.callTool({ name: 'get-sum', arguments: { a: 2, b: 40 } });
    expect(JSON.stringify(sum.content)).toContain('42');
  });
});

describe('stdio proxy transparency', () => {
  const sessions: RawSession[] = [];
  const open = (env?: NodeJS.ProcessEnv) => {
    const session = new RawSession([], fixtureServer('raw-echo-server'), env);
    sessions.push(session);
    return session;
  };
  afterEach(() => {
    for (const session of sessions.splice(0)) session.child.kill();
  });

  it('delivers requests unchanged, including _meta and unknown params', async () => {
    const session = open();
    const sent = {
      jsonrpc: '2.0',
      id: 'string-id-1',
      method: 'echo/raw',
      params: {
        _meta: { progressToken: 7, 'example.com/custom': { nested: [1, 'two', null] } },
        unknownField: { deep: { value: true } },
        unicode: 'é — 中文',
      },
    };
    expect(await session.request(sent)).toEqual({
      jsonrpc: '2.0',
      id: 'string-id-1',
      result: { received: sent },
    });
  });

  it('relays server-to-client requests and the client response', async () => {
    const session = open();
    session.send({ jsonrpc: '2.0', id: 1, method: 'echo/ask-client' });

    expect(await session.next()).toEqual({
      jsonrpc: '2.0',
      id: 'from-server-1',
      method: 'roots/list',
    });
    const answer = { jsonrpc: '2.0', id: 'from-server-1', result: { roots: [] } };
    session.send(answer);

    expect(await session.next()).toEqual({ jsonrpc: '2.0', id: 1, result: { clientSaid: answer } });
  });

  it('relays notifications in both directions', async () => {
    const session = open();
    session.send({ jsonrpc: '2.0', method: 'echo/notify' });
    expect(await session.next()).toEqual({
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { level: 'info', data: 1 },
    });
  });

  it('passes the full environment to the server', async () => {
    const session = open({ ...process.env, MOAT_TEST_TOKEN: 'secret-value' });
    expect(
      await session.request({
        jsonrpc: '2.0',
        id: 1,
        method: 'echo/env',
        params: { name: 'MOAT_TEST_TOKEN' },
      }),
    ).toMatchObject({ result: { value: 'secret-value' } });
  });

  it('passes server stderr through and keeps stdout for protocol messages', async () => {
    const session = open();
    await session.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'echo/stderr',
      params: { text: 'diag' },
    });
    expect(session.stderr).toContain('diag');
  });

  it('drops lines that are not JSON-RPC and keeps going', async () => {
    const session = open();
    // The SDK skips a line that is not JSON at all (stray output), and reports JSON that is
    // not a JSON-RPC message.
    session.child.stdin.write('this is not json\n{"not": "json-rpc"}\n');
    expect(await session.request({ jsonrpc: '2.0', id: 2, method: 'echo/raw' })).toMatchObject({
      id: 2,
    });
    expect(session.stderr).toMatch(/client side/);
  });

  it('exits when the client closes its input', async () => {
    const session = open();
    await session.request({ jsonrpc: '2.0', id: 1, method: 'echo/raw' });
    session.child.stdin.end();
    expect(await session.exited).toBe(0);
  });

  it('exits when the server exits', async () => {
    const session = open();
    session.send({ jsonrpc: '2.0', method: 'echo/exit', params: { code: 3 } });
    expect(await session.exited).not.toBeNull();
  });

  it('fails clearly when the server command does not exist', async () => {
    const session = new RawSession([], ['definitely-not-a-real-command-moat']);
    sessions.push(session);
    expect(await session.exited).toBe(1);
    expect(session.stderr).toContain('could not start');
  });
});
