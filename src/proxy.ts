import type { RequestId, Transport } from '@modelcontextprotocol/server';
import { ProtocolErrorCode, type JSONRPCMessage } from '@modelcontextprotocol/server';

export type Side = 'client' | 'server';

/**
 * `forward` sends a message on to the other side, `reply` sends one back to the sender, and
 * `drop` sends nothing, for messages the interceptor consumed itself.
 */
export type Verdict = { forward: JSONRPCMessage } | { reply: JSONRPCMessage } | { drop: true };

/**
 * A verdict is usually immediate. A promise is for the rare message that has to wait, such as
 * a call held while the user is asked; other messages keep flowing meanwhile.
 */
export interface Interceptor {
  fromClient(message: JSONRPCMessage): Verdict | Promise<Verdict>;
  fromServer(message: JSONRPCMessage): Verdict | Promise<Verdict>;
}

/** Lets an interceptor send messages of its own, such as a question to the user. */
export interface ProxyIO {
  /**
   * `relatedTo` names the request the message belongs to. Over HTTP, that puts it on the
   * stream the client opened for that request rather than the session's general stream.
   */
  send(to: Side, message: JSONRPCMessage, relatedTo?: RequestId): void;
}

export type InterceptorFactory = (io: ProxyIO) => Interceptor;

const passThrough: Interceptor = {
  fromClient: (message) => ({ forward: message }),
  fromServer: (message) => ({ forward: message }),
};

export interface ProxyOptions {
  /** Facing the MCP client: mcp-moat plays the server here. */
  client: Transport;
  /** Facing the real MCP server: mcp-moat plays the client here. */
  server: Transport;
  /** Decides what happens to each message. Defaults to passing everything through. */
  interceptor?: InterceptorFactory | undefined;
  /** Transport errors, including messages that could not be parsed or delivered. */
  onError: (side: Side, error: Error) => void;
  /** Called once both transports have started and messages can flow. */
  ready?: (() => void) | undefined;
}

/**
 * Relays JSON-RPC messages between two transports until either side closes, then closes the
 * other. Resolves once both are closed.
 */
export async function runProxy({
  client,
  server,
  interceptor: createInterceptor,
  onError,
  ready,
}: ProxyOptions): Promise<void> {
  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => (resolveDone = resolve));

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    void Promise.allSettled([client.close(), server.close()]).then(() => {
      resolveDone();
    });
  };

  const transports = { client, server };
  // Over HTTP, a progress notification goes on the stream of the request it reports on. The
  // relay never parses requests for meaning, so it keeps this map from the client's requests.
  const progressOwners = new Map<string | number, RequestId>();
  let initializeId: RequestId | undefined;

  const deliver = (side: Side, message: JSONRPCMessage, relatedTo?: RequestId) => {
    // A held message can be released after the session ended; there is nobody to give it to.
    if (closing) return;
    const related = relatedTo ?? relatedRequestOf(message);
    const options = related === undefined ? undefined : { relatedRequestId: related };
    transports[side].send(message, options).catch((error: unknown) => {
      const failure = error instanceof Error ? error : new Error(String(error));
      onError(side, failure);
      // A request that never reached the other side still gets an answer, or its sender waits
      // for ever. Over HTTP this is a remote server that is down or refused the request.
      if ('method' in message && 'id' in message) {
        const from: Side = side === 'client' ? 'server' : 'client';
        deliver(from, {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: ProtocolErrorCode.InternalError,
            message: `mcp-moat could not deliver this request: ${failure.message}`,
          },
        });
      }
    });
  };

  const relatedRequestOf = (message: JSONRPCMessage): RequestId | undefined => {
    if (!('method' in message) || message.method !== 'notifications/progress') return undefined;
    const token: unknown = message.params?.progressToken;
    return typeof token === 'string' || typeof token === 'number'
      ? progressOwners.get(token)
      : undefined;
  };

  /** Bookkeeping the relay needs from the client's requests and the server's answers. */
  const observe = (from: Side, message: JSONRPCMessage) => {
    if (from === 'client' && 'method' in message && 'id' in message) {
      if (message.method === 'initialize') initializeId = message.id;
      const token: unknown = message.params?._meta?.progressToken;
      if (typeof token === 'string' || typeof token === 'number') {
        progressOwners.set(token, message.id);
      }
    }
    if (from === 'server' && !('method' in message) && 'id' in message) {
      for (const [token, owner] of progressOwners) {
        if (owner === message.id) progressOwners.delete(token);
      }
      // An HTTP transport sends the negotiated version as a header on every later request.
      if (message.id === initializeId && 'result' in message) {
        const version: unknown = message.result.protocolVersion;
        if (typeof version === 'string') server.setProtocolVersion?.(version);
        initializeId = undefined;
      }
    }
  };

  const interceptor = createInterceptor ? createInterceptor({ send: deliver }) : passThrough;

  const relay = (from: Side, message: JSONRPCMessage) => {
    observe(from, message);
    const to: Side = from === 'client' ? 'server' : 'client';
    const apply = (verdict: Verdict) => {
      if ('forward' in verdict) deliver(to, verdict.forward);
      else if ('reply' in verdict) deliver(from, verdict.reply);
    };
    // Fail closed: a message the policy could not judge is not passed on. A request still gets
    // an answer so the sender is not left waiting.
    const failClosed = (error: unknown) => {
      onError(from, new Error(`policy failed on a message: ${String(error)}`));
      if ('method' in message && 'id' in message) {
        deliver(from, {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: ProtocolErrorCode.InternalError,
            message: 'mcp-moat could not evaluate this request',
          },
        });
      }
    };

    let verdict: Verdict | Promise<Verdict>;
    try {
      verdict =
        from === 'client' ? interceptor.fromClient(message) : interceptor.fromServer(message);
    } catch (error) {
      failClosed(error);
      return;
    }
    // Immediate verdicts are applied synchronously, so messages that need no wait keep the
    // order they arrived in.
    if (verdict instanceof Promise) verdict.then(apply, failClosed);
    else apply(verdict);
  };

  client.onmessage = (message) => {
    relay('client', message);
  };
  server.onmessage = (message) => {
    relay('server', message);
  };
  client.onerror = (error) => {
    onError('client', error);
  };
  server.onerror = (error) => {
    onError('server', error);
  };
  client.onclose = shutdown;
  server.onclose = shutdown;

  // The server starts first so nothing the client sends early has nowhere to go: until the
  // client side starts, its input waits in the OS pipe.
  await server.start();
  await client.start();
  ready?.();
  return done;
}
