import { afterEach, describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { listen, type Listener, type SessionRunner } from '../src/listen.js';

const TOKEN = 'listen-test-token-0123456789-0123456789';

let listener: Listener | undefined;
afterEach(async () => {
  await listener?.close();
  listener = undefined;
});

/** A session that serves one echo tool and records when it ends. */
function echoSessions() {
  const ended: number[] = [];
  let count = 0;
  const session: SessionRunner = async (upstream, ready) => {
    const id = ++count;
    const server = new McpServer({ name: 'echo', version: '0' });
    server.registerTool('echo', { inputSchema: z.object({ text: z.string() }) }, ({ text }) => ({
      content: [{ type: 'text', text }],
    }));
    const closed = new Promise<void>((resolve) => (server.server.onclose = resolve));
    await server.connect(upstream);
    ready();
    await closed;
    ended.push(id);
  };
  return { session, ended };
}

async function connect(url: string) {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  });
  const client = new Client({ name: 'listen-test', version: '0' });
  await client.connect(transport);
  return { client, transport };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('listen', () => {
  it('ends a session when its client ends it', async () => {
    const { session, ended } = echoSessions();
    listener = await listen({ host: '127.0.0.1', port: 0, token: TOKEN, session, log: () => {} });
    const { client, transport } = await connect(listener.url);
    await transport.terminateSession();
    await client.close();
    await pause(100);
    expect(ended).toEqual([1]);
  });

  it('ends an idle session whose client went away, and keeps one that is connected', async () => {
    const { session, ended } = echoSessions();
    listener = await listen({
      host: '127.0.0.1',
      port: 0,
      token: TOKEN,
      session,
      log: () => {},
      idleMs: 200,
    });
    const gone = await connect(listener.url);
    await gone.client.close();
    const staying = await connect(listener.url);
    await pause(700);
    expect(ended).toEqual([1]);
    const result = await staying.client.callTool({
      name: 'echo',
      arguments: { text: 'still here' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'still here' }]);
    await staying.client.close();
  });

  it('refuses more sessions than its limit', async () => {
    const { session } = echoSessions();
    listener = await listen({
      host: '127.0.0.1',
      port: 0,
      token: TOKEN,
      session,
      log: () => {},
      maxSessions: 1,
    });
    const first = await connect(listener.url);
    await expect(connect(listener.url)).rejects.toThrow(/503|Too many sessions/);
    await first.client.close();
  });
});
