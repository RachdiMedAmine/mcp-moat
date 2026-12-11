import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ErrorCode, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

export type Side = 'client' | 'server';

/** `forward` sends a message on to the other side; `reply` sends it back to the sender. */
export type Verdict = { forward: JSONRPCMessage } | { reply: JSONRPCMessage };

export interface Interceptor {
  fromClient(message: JSONRPCMessage): Verdict;
  fromServer(message: JSONRPCMessage): Verdict;
}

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
  interceptor?: Interceptor | undefined;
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
  interceptor = passThrough,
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

  const deliver = (to: Transport, side: Side, message: JSONRPCMessage) => {
    to.send(message).catch((error: unknown) => {
      onError(side, error instanceof Error ? error : new Error(String(error)));
    });
  };

  const transports = { client, server };
  const relay = (from: Side, message: JSONRPCMessage) => {
    const to: Side = from === 'client' ? 'server' : 'client';
    let verdict: Verdict;
    try {
      verdict =
        from === 'client' ? interceptor.fromClient(message) : interceptor.fromServer(message);
    } catch (error) {
      // Fail closed: a message the policy could not judge is not passed on. A request still gets
      // an answer so the sender is not left waiting.
      onError(from, new Error(`policy failed on a message: ${String(error)}`));
      if ('method' in message && 'id' in message) {
        deliver(transports[from], from, {
          jsonrpc: '2.0',
          id: message.id,
          error: {
            code: ErrorCode.InternalError,
            message: 'mcp-moat could not evaluate this request',
          },
        });
      }
      return;
    }
    if ('forward' in verdict) deliver(transports[to], to, verdict.forward);
    else deliver(transports[from], from, verdict.reply);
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
