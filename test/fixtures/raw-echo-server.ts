// A stdio peer that speaks raw newline-delimited JSON-RPC without the SDK, so tests can see
// exactly what the proxy delivered, byte for byte after parsing.
import { createInterface } from 'node:readline';

interface Message {
  jsonrpc: '2.0';
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
}

const send = (message: object) => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};

const waitingOnClient = new Map<string | number, string | number>();

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line) as Message;

  if (message.method === undefined) {
    // A response from the client to a request we sent through the proxy.
    const original = message.id === undefined ? undefined : waitingOnClient.get(message.id);
    if (original !== undefined)
      send({ jsonrpc: '2.0', id: original, result: { clientSaid: message } });
    return;
  }

  const { id, params = {} } = message;
  switch (message.method) {
    case 'echo/raw':
      send({ jsonrpc: '2.0', id, result: { received: message } });
      break;
    case 'echo/env':
      send({ jsonrpc: '2.0', id, result: { value: process.env[String(params.name)] ?? null } });
      break;
    case 'echo/stderr':
      process.stderr.write(`${String(params.text)}\n`);
      send({ jsonrpc: '2.0', id, result: {} });
      break;
    case 'echo/ask-client':
      if (id !== undefined) waitingOnClient.set('from-server-1', id);
      send({ jsonrpc: '2.0', id: 'from-server-1', method: 'roots/list' });
      break;
    case 'echo/notify':
      send({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 1 } });
      break;
    case 'echo/exit':
      process.exit(Number(params.code ?? 0));
  }
});
