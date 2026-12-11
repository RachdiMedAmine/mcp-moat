import { describe, expect, it } from 'vitest';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { parseConfig } from '../src/config.js';
import { policyInterceptor } from '../src/enforce.js';
import { compilePolicy } from '../src/policy.js';
import { runProxy, type Interceptor } from '../src/proxy.js';

const server = parseConfig('servers: { s: { tools: { ok: allow } } }').servers.s;
if (!server) throw new Error('fixture config has no server "s"');
const interceptor = () => policyInterceptor(compilePolicy(server), () => undefined);

const toolsListResult = (id: number | string): JSONRPCMessage => ({
  jsonrpc: '2.0',
  id,
  result: { tools: [{ name: 'ok' }, { name: 'hidden' }, { notATool: true }], nextCursor: 'c2' },
});

describe('policyInterceptor', () => {
  it('filters a tools/list result and keeps its other fields', () => {
    const policy = interceptor();
    policy.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(policy.fromServer(toolsListResult(1))).toEqual({
      forward: { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'ok' }], nextCursor: 'c2' } },
    });
  });

  it('leaves a response alone when its id belongs to a different request', () => {
    const policy = interceptor();
    // Only answers to tools/list are filtered, so whatever answers this ping passes untouched.
    policy.fromClient({ jsonrpc: '2.0', id: 1, method: 'ping' });
    expect(policy.fromServer(toolsListResult(1))).toEqual({ forward: toolsListResult(1) });
  });

  it('filters each tools/list result only once', () => {
    const policy = interceptor();
    policy.fromClient({ jsonrpc: '2.0', id: 'a', method: 'tools/list' });
    policy.fromServer(toolsListResult('a'));
    expect(policy.fromServer(toolsListResult('a'))).toEqual({ forward: toolsListResult('a') });
  });

  it.each([
    ['no tool name', {}],
    ['a non-string tool name', { name: 7 }],
    ['arguments that are not an object', { name: 'ok', arguments: ['x'] }],
    ['a tool the policy does not allow', { name: 'hidden' }],
  ])('answers a tools/call with %s itself', (_, params) => {
    const verdict = interceptor().fromClient({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params,
    });
    expect(verdict).toMatchObject({ reply: { id: 9, result: { isError: true } } });
  });

  it('forwards an allowed call untouched', () => {
    const call: JSONRPCMessage = {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'ok', arguments: { x: 1 }, _meta: { progressToken: 1 } },
    };
    expect(interceptor().fromClient(call)).toEqual({ forward: call });
  });
});

describe('runProxy with a failing interceptor', () => {
  it('answers a request with an error instead of forwarding it', async () => {
    const [clientEnd, proxyClientSide] = InMemoryTransport.createLinkedPair();
    const [proxyServerSide, serverEnd] = InMemoryTransport.createLinkedPair();
    const throwing: Interceptor = {
      fromClient: () => {
        throw new Error('bug');
      },
      fromServer: (message) => ({ forward: message }),
    };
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
      interceptor: throwing,
      onError: (side, error) => errors.push(`${side}: ${error.message}`),
    });
    await clientEnd.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x' } });
    await clientEnd.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await new Promise((resolve) => setImmediate(resolve));

    expect(reachedServer).toEqual([]);
    expect(reachedClient).toMatchObject([{ id: 1, error: { code: -32603 } }]);
    expect(errors).toHaveLength(2);

    await clientEnd.close();
    await done;
  });
});
