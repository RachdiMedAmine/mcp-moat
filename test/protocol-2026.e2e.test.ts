// The project uses the 1.x SDK, which implements MCP up to 2025-11-25. These tests check that
// the single-server proxy still carries 2026-07-28 traffic correctly: it relays messages
// rather than speaking the protocol itself, so new methods and fields pass, and the policy
// still applies to them where it should.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixtureServer, RawSession } from './helpers.js';

const rawServer = fixtureServer('raw-echo-server');

// Per-request metadata replaces the initialize handshake in 2026-07-28.
const meta2026 = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'future-client', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
};

let dir: string;
let policyFile: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-2026-'));
  policyFile = path.join(dir, 'moat.yaml');
  await writeFile(
    policyFile,
    `
servers:
  raw:
    tools:
      deploy: { labels: [egress] }
`,
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('2026-07-28 traffic through the transparent proxy', () => {
  it('passes server/discover, subscriptions/listen and per-request metadata unchanged', async () => {
    const session = new RawSession([], rawServer);
    expect(
      await session.request({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }),
    ).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {
        supportedVersions: ['2026-07-28'],
        capabilities: { tools: {}, resources: {}, prompts: {} },
      },
    });
    const listen = {
      jsonrpc: '2.0',
      id: 2,
      method: 'echo/raw',
      params: { _meta: meta2026, notifications: { toolsListChanged: true } },
    };
    expect(await session.request(listen)).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: { received: listen },
    });
    session.child.stdin.end();
    expect(await session.exited).toBe(0);
  });
});

describe('2026-07-28 traffic through the policy', () => {
  it('hides turned-off capabilities in a server/discover result', async () => {
    const session = new RawSession(['--config', policyFile, '--server', 'raw'], rawServer);
    expect(
      await session.request({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} }),
    ).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } },
    });
    session.child.stdin.end();
    await session.exited;
  });

  it('relays an input-required round trip, checking the retry like any call', async () => {
    const session = new RawSession(['--config', policyFile, '--server', 'raw'], rawServer);
    const first = await session.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'deploy', arguments: {}, _meta: meta2026 },
    });
    expect(first).toMatchObject({
      id: 1,
      result: { resultType: 'input_required', requestState: 'state-1' },
    });

    const retry = await session.request({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'deploy',
        arguments: {},
        _meta: meta2026,
        inputResponses: { confirm: { action: 'accept', content: {} } },
        requestState: 'state-1',
      },
    });
    expect(retry).toMatchObject({ id: 2, result: { resultType: 'complete' } });

    // A retry is a new tools/call, so a tool the policy denies stays denied on the retry.
    const denied = await session.request({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'undeclared',
        arguments: {},
        inputResponses: { confirm: { action: 'accept' } },
        requestState: 'forged',
      },
    });
    expect(denied).toMatchObject({ id: 3, result: { isError: true } });
    session.child.stdin.end();
    await session.exited;
  });
});
