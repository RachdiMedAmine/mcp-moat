import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ErrorCode, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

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
  send(to: Side, message: JSONRPCMessage): void;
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
  const deliver = (side: Side, message: JSONRPCMessage) => {
    // A held message can be released after the session ended; there is nobody to give it to.
    if (closing) return;
    transports[side].send(message).catch((error: unknown) => {
      onError(side, error instanceof Error ? error : new Error(String(error)));
    });
  };

  const interceptor = createInterceptor ? createInterceptor({ send: deliver }) : passThrough;

  const relay = (from: Side, message: JSONRPCMessage) => {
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
            code: ErrorCode.InternalError,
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

  return done;
}
