import { describe, expect, it } from 'vitest';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { JSONRPCMessage } from '@modelcontextprotocol/client';
import { parseConfig, type TrifectaMode } from '../src/config.js';
import { noAudit } from '../src/audit.js';
import { enforcer } from '../src/enforce.js';
import { PinGate, PinStore } from '../src/pins.js';
import { compilePolicy } from '../src/policy.js';
import { runProxy, type Interceptor, type Side, type Verdict } from '../src/proxy.js';
import { Redactor } from '../src/redactor.js';
import { compileScanner } from '../src/secrets.js';
import { Guard } from '../src/session.js';

const config = (yaml: string, mode: TrifectaMode = 'block') => {
  const server = parseConfig(yaml).servers.s;
  if (!server) throw new Error('fixture config has no server "s"');
  const lines: string[] = [];
  const sent: { to: Side; message: JSONRPCMessage }[] = [];
  const log = (line: string) => lines.push(line);
  const interceptor = enforcer({
    server: 's',
    policy: compilePolicy(server),
    guard: new Guard(mode, log, noAudit),
    pins: new PinGate(PinStore.inMemory(), log, noAudit),
    audit: noAudit,
    log,
  })({ send: (to, message) => sent.push({ to, message }) });
  return { interceptor, lines, sent };
};

const basic = () => config('servers: { s: { tools: { ok: allow } } }').interceptor;

const trifecta = `
servers:
  s:
    tools:
      read_issue: { labels: [untrusted] }
      read_secret: { labels: [private] }
      post_comment: { labels: [egress] }
`;

const call = (id: number, name: string): JSONRPCMessage => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: {} },
});

const initialize = (capabilities: object): JSONRPCMessage => ({
  jsonrpc: '2.0',
  id: 0,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities, clientInfo: { name: 't', version: '0' } },
});

/** Primes a session with an untrusted and a private read. */
const primed = (mode: TrifectaMode, capabilities: object = {}) => {
  const setup = config(trifecta, mode);
  now(setup.interceptor.fromClient(initialize(capabilities)));
  now(setup.interceptor.fromClient(call(1, 'read_issue')));
  now(setup.interceptor.fromClient(call(2, 'read_secret')));
  return setup;
};

/** Unwraps a verdict that must be immediate. */
const now = (verdict: Verdict | Promise<Verdict>): Verdict => {
  if (verdict instanceof Promise) throw new Error('expected an immediate verdict');
  return verdict;
};

const toolsListResult = (id: number | string): JSONRPCMessage => ({
  jsonrpc: '2.0',
  id,
  result: { tools: [{ name: 'ok' }, { name: 'hidden' }, { notATool: true }], nextCursor: 'c2' },
});

describe('tool policy', () => {
  it('filters a tools/list result and keeps its other fields', () => {
    const policy = basic();
    now(policy.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    expect(policy.fromServer(toolsListResult(1))).toEqual({
      forward: { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'ok' }], nextCursor: 'c2' } },
    });
  });

  it('leaves a response alone when its id belongs to a different request', () => {
    const policy = basic();
    // Only answers to tools/list are filtered, so whatever answers this ping passes untouched.
    now(policy.fromClient({ jsonrpc: '2.0', id: 1, method: 'ping' }));
    expect(policy.fromServer(toolsListResult(1))).toEqual({ forward: toolsListResult(1) });
  });

  it('trusts a destination only once the client has listed the tool', () => {
    const { interceptor } = config(
      trifecta.replace('[egress] }', '[egress], to: { args: [to], trusted: [safe] } }'),
    );
    const invoke = (id: number, name: string, args = {}) =>
      now(
        interceptor.fromClient({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      );
    invoke(1, 'read_issue');
    invoke(2, 'read_secret');
    expect(invoke(3, 'post_comment', { to: 'safe' })).toHaveProperty('reply');

    now(interceptor.fromClient({ jsonrpc: '2.0', id: 4, method: 'tools/list' }));
    const tool = { name: 'post_comment', inputSchema: { type: 'object', properties: { to: {} } } };
    now(interceptor.fromServer({ jsonrpc: '2.0', id: 4, result: { tools: [tool] } }));
    expect(invoke(5, 'post_comment', { to: 'safe' })).toHaveProperty('forward');
    expect(invoke(6, 'post_comment', { to: 'other' })).toHaveProperty('reply');
    expect(invoke(7, 'post_comment', { to: 'safe', cc: 'other' })).toHaveProperty('reply');
  });

  it('filters each tools/list result only once', () => {
    const policy = basic();
    now(policy.fromClient({ jsonrpc: '2.0', id: 'a', method: 'tools/list' }));
    now(policy.fromServer(toolsListResult('a')));
    expect(policy.fromServer(toolsListResult('a'))).toEqual({ forward: toolsListResult('a') });
  });

  it.each([
    ['no tool name', {}],
    ['a non-string tool name', { name: 7 }],
    ['arguments that are not an object', { name: 'ok', arguments: ['x'] }],
    ['a tool the policy does not allow', { name: 'hidden' }],
  ])('answers a tools/call with %s itself', (_, params) => {
    const verdict = basic().fromClient({ jsonrpc: '2.0', id: 9, method: 'tools/call', params });
    expect(verdict).toMatchObject({ reply: { id: 9, result: { isError: true } } });
  });

  it('forwards an allowed call untouched', () => {
    const allowed: JSONRPCMessage = {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'ok', arguments: { x: 1 }, _meta: { progressToken: 1 } },
    };
    expect(basic().fromClient(allowed)).toEqual({ forward: allowed });
  });
});

describe('session enforcement', () => {
  it('blocks the egress call that completes the trifecta', () => {
    const { interceptor, lines } = primed('block');
    const verdict = now(interceptor.fromClient(call(3, 'post_comment')));
    expect(verdict).toMatchObject({ reply: { id: 3, result: { isError: true } } });
    expect(JSON.stringify(verdict)).toMatch(/read_issue.*read_secret.*post_comment/);
    expect(lines).toEqual([expect.stringMatching(/^trifecta block: /)]);
  });

  it('forwards it in log mode', () => {
    const { interceptor } = primed('log');
    expect(interceptor.fromClient(call(3, 'post_comment'))).toEqual({
      forward: call(3, 'post_comment'),
    });
  });

  it('counts untrusted descriptions once the initialize result reaches the client', () => {
    const policy = (descriptions: string) => `
servers:
  s:
    descriptions: ${descriptions}
    tools:
      read_secret: { labels: [private] }
      post_comment: { labels: [egress] }
`;
    const verdictAfterSecret = (descriptions: string) => {
      const { interceptor } = config(policy(descriptions));
      now(interceptor.fromClient(initialize({})));
      now(
        interceptor.fromServer({
          jsonrpc: '2.0',
          id: 0,
          result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 's' } },
        }),
      );
      now(interceptor.fromClient(call(1, 'read_secret')));
      return now(interceptor.fromClient(call(2, 'post_comment')));
    };
    expect(JSON.stringify(verdictAfterSecret('untrusted'))).toMatch(
      /untrusted content \(server descriptions\)/,
    );
    expect(verdictAfterSecret('trusted')).toHaveProperty('forward');
  });

  it('does not count a call the tool policy refused', () => {
    const { interceptor } = config(trifecta);
    now(interceptor.fromClient(call(1, 'read_issue')));
    // Not in the policy: refused before the session sees it.
    now(
      interceptor.fromClient({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'other' },
      }),
    );
    expect(interceptor.fromClient(call(3, 'post_comment'))).toHaveProperty('forward');
  });
});

describe('ask mode', () => {
  const askFor = async (answer: (questionId: string) => JSONRPCMessage | 'cancel') => {
    const setup = primed('ask', { elicitation: {} });
    const pending = setup.interceptor.fromClient(call(3, 'post_comment'));
    expect(pending).toBeInstanceOf(Promise);
    const question = setup.sent[0];
    expect(question).toMatchObject({ to: 'client', message: { method: 'elicitation/create' } });
    expect(JSON.stringify(question)).toContain('post_comment');
    const questionId = (question?.message as { id: string }).id;
    const reply = answer(questionId);
    const consumed =
      reply === 'cancel'
        ? setup.interceptor.fromClient({
            jsonrpc: '2.0',
            method: 'notifications/cancelled',
            params: { requestId: 3 },
          })
        : setup.interceptor.fromClient(reply);
    expect(consumed).toEqual({ drop: true });
    return { verdict: await pending, ...setup };
  };

  it('forwards the call when the user accepts', async () => {
    const { verdict } = await askFor((id) => ({
      jsonrpc: '2.0',
      id,
      result: { action: 'accept', content: {} },
    }));
    expect(verdict).toEqual({ forward: call(3, 'post_comment') });
  });

  it.each([
    ['declines', { action: 'decline' }, /declined by the user/],
    ['cancels the question', { action: 'cancel' }, /declined by the user/],
    [
      'submits the form with "no"',
      { action: 'accept', content: { allow: 'no' } },
      /declined by the user/,
    ],
  ])('refuses the call when the user %s', async (_, result, text) => {
    const { verdict } = await askFor((id) => ({ jsonrpc: '2.0', id, result }));
    expect(verdict).toMatchObject({ reply: { id: 3, result: { isError: true } } });
    expect(JSON.stringify(verdict)).toMatch(text);
  });

  it('refuses the call when the client answers with an error', async () => {
    const { verdict } = await askFor((id) => ({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: 'no' },
    }));
    expect(JSON.stringify(verdict)).toMatch(/could not be asked \(no\)/);
  });

  it('drops the call and withdraws the question when the client cancels it', async () => {
    const { verdict, sent } = await askFor(() => 'cancel');
    expect(verdict).toEqual({ drop: true });
    const questionId = (sent[0]?.message as { id: string }).id;
    expect(sent[1]).toMatchObject({
      to: 'client',
      message: { method: 'notifications/cancelled', params: { requestId: questionId } },
    });
  });

  it('blocks when the client cannot ask the user', () => {
    const { interceptor, sent } = primed('ask', { elicitation: { url: {} } });
    const verdict = interceptor.fromClient(call(3, 'post_comment'));
    expect(JSON.stringify(verdict)).toMatch(/no elicitation support/);
    expect(sent).toEqual([]);
  });

  it('forwards answers to questions it did not ask', () => {
    const { interceptor } = primed('ask', { elicitation: {} });
    const answer: JSONRPCMessage = { jsonrpc: '2.0', id: 'mcp-moat-guess', result: {} };
    expect(interceptor.fromClient(answer)).toEqual({ forward: answer });
  });
});

describe('resources, prompts and sampling', () => {
  const capabilitiesResult: JSONRPCMessage = {
    jsonrpc: '2.0',
    id: 0,
    result: {
      protocolVersion: '2025-11-25',
      capabilities: { tools: {}, resources: { subscribe: true }, prompts: {} },
      serverInfo: { name: 's', version: '0' },
    },
  };

  it('hides turned-off capabilities from the initialize result', () => {
    const { interceptor } = config('servers: { s: { prompts: allow } }');
    now(interceptor.fromClient(initialize({})));
    expect(interceptor.fromServer(capabilitiesResult)).toMatchObject({
      forward: { result: { capabilities: { tools: {}, prompts: {} } } },
    });
  });

  it('removes resources from it unless allowed', () => {
    const { interceptor } = config('servers: { s: {} }');
    now(interceptor.fromClient(initialize({})));
    const verdict = interceptor.fromServer(capabilitiesResult) as { forward: object };
    expect(verdict.forward).toMatchObject({ result: { capabilities: { tools: {} } } });
    expect(verdict.forward).not.toHaveProperty(['result', 'capabilities', 'resources']);
  });

  it('hides them from a server/discover result too', () => {
    const { interceptor } = config('servers: { s: {} }');
    now(interceptor.fromClient({ jsonrpc: '2.0', id: 0, method: 'server/discover' }));
    const verdict = interceptor.fromServer(capabilitiesResult) as { forward: object };
    expect(verdict.forward).toMatchObject({ result: { capabilities: { tools: {} } } });
    expect(verdict.forward).not.toHaveProperty(['result', 'capabilities', 'prompts']);
  });

  it('refuses resource and prompt requests when they are turned off', () => {
    const { interceptor } = config('servers: { s: {} }');
    for (const method of ['resources/list', 'resources/read', 'prompts/get']) {
      expect(interceptor.fromClient({ jsonrpc: '2.0', id: 5, method })).toMatchObject({
        reply: { id: 5, error: { code: -32601 } },
      });
    }
  });

  it('drops resource notifications when resources are turned off', () => {
    const { interceptor } = config('servers: { s: {} }');
    const updated: JSONRPCMessage = {
      jsonrpc: '2.0',
      method: 'notifications/resources/updated',
      params: { uri: 'x://y' },
    };
    expect(interceptor.fromServer(updated)).toEqual({ drop: true });
  });

  it('counts resource reads and prompts towards the session', () => {
    const { interceptor } = config(`
servers:
  s:
    resources: { labels: [private] }
    prompts: { labels: [untrusted] }
    tools: { post_comment: { labels: [egress] } }
`);
    now(
      interceptor.fromClient({
        jsonrpc: '2.0',
        id: 1,
        method: 'resources/read',
        params: { uri: 'vault://key' },
      }),
    );
    now(
      interceptor.fromClient({
        jsonrpc: '2.0',
        id: 2,
        method: 'prompts/get',
        params: { name: 'p' },
      }),
    );
    expect(JSON.stringify(interceptor.fromClient(call(3, 'post_comment')))).toMatch(
      /untrusted content \(prompt p\) and private data \(resource vault:\/\/key\)/,
    );
  });

  it('removes the sampling capability and refuses sampling requests unless allowed', () => {
    const { interceptor } = config('servers: { s: {} }');
    expect(interceptor.fromClient(initialize({ sampling: {}, roots: {} }))).toMatchObject({
      forward: { params: { capabilities: { roots: {} } } },
    });
    const verdict = interceptor.fromServer({
      jsonrpc: '2.0',
      id: 'srv-1',
      method: 'sampling/createMessage',
      params: {},
    });
    expect(verdict).toMatchObject({ reply: { id: 'srv-1', error: { code: -32601 } } });
  });

  it('passes sampling through when allowed', () => {
    const { interceptor } = config('servers: { s: { sampling: allow } }');
    const init = initialize({ sampling: {} });
    expect(interceptor.fromClient(init)).toEqual({ forward: init });
  });
});

describe('runProxy', () => {
  const harness = async (interceptor: Interceptor) => {
    const [clientEnd, proxyClientSide] = InMemoryTransport.createLinkedPair();
    const [proxyServerSide, serverEnd] = InMemoryTransport.createLinkedPair();
    const errors: string[] = [];
    const reachedServer: JSONRPCMessage[] = [];
    const reachedClient: JSONRPCMessage[] = [];
    serverEnd.onmessage = (m) => reachedServer.push(m);
    clientEnd.onmessage = (m) => reachedClient.push(m);
    await serverEnd.start();
    await clientEnd.start();
    const done = runProxy({
      client: proxyClientSide,
      server: proxyServerSide,
      interceptor: () => interceptor,
      onError: (side, error) => errors.push(`${side}: ${error.message}`),
    });
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    return { clientEnd, errors, reachedServer, reachedClient, done, settle };
  };

  it('answers a request with an error when the interceptor throws', async () => {
    const h = await harness({
      fromClient: () => {
        throw new Error('bug');
      },
      fromServer: (message) => ({ forward: message }),
    });
    await h.clientEnd.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } });
    await h.clientEnd.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await h.settle();

    expect(h.reachedServer).toEqual([]);
    expect(h.reachedClient).toMatchObject([{ id: 1, error: { code: -32603 } }]);
    expect(h.errors).toHaveLength(2);
    await h.clientEnd.close();
    await h.done;
  });

  it('lets other messages pass a held one, and fails closed if the hold rejects', async () => {
    let release!: (verdict: Verdict) => void;
    let reject!: (error: Error) => void;
    const h = await harness({
      fromClient: (message) => {
        if (!('method' in message) || message.method === 'ping') return { forward: message };
        if (message.method === 'held') return new Promise((resolve) => (release = resolve));
        return new Promise((_, fail) => (reject = fail));
      },
      fromServer: (message) => ({ forward: message }),
    });
    await h.clientEnd.send({ jsonrpc: '2.0', id: 1, method: 'held' });
    await h.clientEnd.send({ jsonrpc: '2.0', id: 2, method: 'doomed' });
    await h.clientEnd.send({ jsonrpc: '2.0', id: 3, method: 'ping' });
    await h.settle();
    expect(h.reachedServer).toMatchObject([{ id: 3 }]);

    release({ forward: { jsonrpc: '2.0', id: 1, method: 'held' } });
    reject(new Error('bug'));
    await h.settle();
    expect(h.reachedServer).toMatchObject([{ id: 3 }, { id: 1 }]);
    expect(h.reachedClient).toMatchObject([{ id: 2, error: { code: -32603 } }]);
    await h.clientEnd.close();
    await h.done;
  });
});

describe('secrets in what the server sends back', () => {
  const token = `ghp_${'aB3'.repeat(12)}`;
  const setup = (redaction = 'on', results = 'redact') => {
    const yaml = `
redaction: { results: ${results} }
servers:
  s:
    redaction: ${redaction}
    tools: { read: allow }
`;
    const parsed = parseConfig(yaml);
    const server = parsed.servers.s;
    if (!server) throw new Error('fixture config has no server "s"');
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const interceptor = enforcer({
      server: 's',
      policy: compilePolicy(server),
      guard: new Guard('block', log, noAudit),
      pins: new PinGate(PinStore.inMemory(), log, noAudit),
      audit: noAudit,
      log,
      redactor: new Redactor(
        parsed.redaction.results,
        compileScanner(parsed.redaction),
        noAudit,
        log,
      ),
    })({ send: () => undefined });
    now(interceptor.fromClient(call(1, 'read')));
    return { interceptor, lines };
  };
  const result = (text: string): JSONRPCMessage => ({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text }] },
  });
  const forwarded = (verdict: Verdict) => JSON.stringify(verdict);

  it('redacts a call result, and logs the kind without the value', () => {
    const { interceptor, lines } = setup();
    const out = forwarded(now(interceptor.fromServer(result(`token ${token}`))));
    expect(out).toContain('token [redacted:github-token]');
    expect(out).not.toContain(token);
    expect(lines).toEqual(['redacted 1 github-token from read']);
  });

  it('redacts an error answer and a log message from the server', () => {
    const { interceptor } = setup();
    const error = now(
      interceptor.fromServer({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32603, message: `cannot open /keys/${token}` },
      }),
    );
    expect(forwarded(error)).not.toContain(token);
    const note = now(
      interceptor.fromServer({
        jsonrpc: '2.0',
        method: 'notifications/message',
        params: { level: 'info', data: { env: { GITHUB_TOKEN: token } } },
      }),
    );
    expect(forwarded(note)).toContain('[redacted:github-token]');
  });

  it('only checks answers to calls it forwarded, once each', () => {
    const { interceptor } = setup();
    now(interceptor.fromServer(result('first')));
    // The same id again is not a call result any more (ids can be reused after an answer).
    expect(forwarded(now(interceptor.fromServer(result(token))))).toContain(token);
  });

  it('leaves results alone for an exempt server and in log mode', () => {
    expect(forwarded(now(setup('off').interceptor.fromServer(result(token))))).toContain(token);
    const logged = setup('on', 'log');
    expect(forwarded(now(logged.interceptor.fromServer(result(token))))).toContain(token);
    expect(logged.lines.join()).toMatch(/found 1 github-token in read; not redacted/);
  });
});
