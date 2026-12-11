import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

export type Side = 'client' | 'server';

export interface ProxyOptions {
  /** Facing the MCP client: mcp-moat plays the server here. */
  client: Transport;
  /** Facing the real MCP server: mcp-moat plays the client here. */
  server: Transport;
  /** Transport errors, including messages that could not be parsed or delivered. */
  onError: (side: Side, error: Error) => void;
}

/**
 * Relays JSON-RPC messages between two transports until either side closes, then closes the
 * other. Resolves once both are closed.
 */
export async function runProxy({ client, server, onError }: ProxyOptions): Promise<void> {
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

  client.onmessage = (message) => {
    deliver(server, 'server', message);
  };
  server.onmessage = (message) => {
    deliver(client, 'client', message);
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
