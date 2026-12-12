// The single-server proxy relays messages rather than speaking the protocol itself. These
// tests check that it carries 2026-07-28 traffic correctly at the wire level: new methods and
// fields pass, the policy still applies where it should, and ask mode asks in band (ADR 0015).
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

describe('ask mode for 2026-07-28 clients in single-server mode', () => {
  let askPolicy: string;
  beforeAll(async () => {
    askPolicy = path.join(dir, 'ask.yaml');
    await writeFile(
      askPolicy,
      `
session: { trifecta: ask }
servers:
  raw:
    tools:
      read_issue: { labels: [untrusted] }
      read_secret: { labels: [private] }
      deploy: { labels: [egress] }
`,
    );
  });

  type Reply = { id: number; result: Record<string, unknown> };
  let nextId = 1;
  const call = async (
    session: RawSession,
    name: string,
    args: object,
    extra: object = {},
    meta: object = meta2026,
  ) =>
    (await session.request({
      jsonrpc: '2.0',
      id: nextId++,
      method: 'tools/call',
      params: { name, arguments: args, _meta: meta, ...extra },
    })) as Reply;
  const primed = async (meta: object = meta2026) => {
    const session = new RawSession(['--config', askPolicy, '--server', 'raw'], rawServer);
    await call(session, 'read_issue', {}, {}, meta);
    await call(session, 'read_secret', {}, {}, meta);
    return session;
  };
  const accept = { 'mcp-moat.approval': { action: 'accept', content: {} } };
  const blocked = (reply: Reply) => JSON.stringify(reply.result);

  it("asks in band, then carries the approved call through the server's own round", async () => {
    const session = await primed();
    const asked = await call(session, 'deploy', { target: 'prod' });
    expect(asked.result).toMatchObject({
      resultType: 'input_required',
      inputRequests: {
        'mcp-moat.approval': {
          method: 'elicitation/create',
          params: {
            message: expect.stringMatching(
              /target: "prod"\n\nWhy: .*untrusted content.*\nAllow this call\?/,
            ) as string,
          },
        },
      },
    });
    const ours = String(asked.result.requestState);
    expect(ours).toMatch(/^mcp-moat\.v1\./);

    // Approved: the server gets the call as first sent, and asks its own question.
    const serverAsks = await call(
      session,
      'deploy',
      { target: 'prod' },
      {
        inputResponses: accept,
        requestState: ours,
      },
    );
    expect(serverAsks.result).toMatchObject({
      resultType: 'input_required',
      inputRequests: { confirm: { method: 'elicitation/create' } },
    });
    const continued = String(serverAsks.result.requestState);
    expect(continued).toMatch(/^mcp-moat\.v1\./);

    // The server's round goes through without a new question, with the server's own state.
    const done = await call(
      session,
      'deploy',
      { target: 'prod' },
      {
        inputResponses: { confirm: { action: 'accept', content: {} } },
        requestState: continued,
      },
    );
    expect(done.result.resultType).toBe('complete');
    expect(blocked(done)).toContain('\\"requestState\\":\\"state-1\\"');
    expect(blocked(done)).not.toContain('mcp-moat.approval');

    // A spent approval cannot be replayed.
    const replay = await call(
      session,
      'deploy',
      { target: 'prod' },
      {
        inputResponses: accept,
        requestState: ours,
      },
    );
    expect(blocked(replay)).toMatch(
      /Blocked by mcp-moat: the approval could not be used: its approval was already used/,
    );
    session.child.stdin.end();
    await session.exited;
  });

  it('refuses an approval reused for other arguments, edited, or declined', async () => {
    const session = await primed();
    const state = async () =>
      String((await call(session, 'deploy', { target: 'prod' })).result.requestState);

    const swapped = await call(
      session,
      'deploy',
      { target: 'attacker' },
      {
        inputResponses: accept,
        requestState: await state(),
      },
    );
    expect(blocked(swapped)).toContain('its approval was given for a different call');

    const real = await state();
    const edited = await call(
      session,
      'deploy',
      { target: 'prod' },
      {
        inputResponses: accept,
        requestState: `${real.slice(0, -4)}AAAA`,
      },
    );
    expect(blocked(edited)).toContain('altered or comes from another session');

    const declined = await call(
      session,
      'deploy',
      { target: 'prod' },
      {
        inputResponses: { 'mcp-moat.approval': { action: 'decline' } },
        requestState: await state(),
      },
    );
    expect(blocked(declined)).toMatch(/declined by the user/);
    session.child.stdin.end();
    await session.exited;
  });

  it('refuses when the client cannot ask the user', async () => {
    const noElicitation = { ...meta2026, 'io.modelcontextprotocol/clientCapabilities': {} };
    const session = await primed(noElicitation);
    const reply = await call(session, 'deploy', {}, {}, noElicitation);
    expect(blocked(reply)).toContain('the client cannot ask the user (no elicitation support)');
    session.child.stdin.end();
    await session.exited;
  });
});
