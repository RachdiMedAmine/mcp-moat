// Plays one recorded MCPMark run back for the gateway check in run.ts: offers the tools the run
// used, and answers its calls in order. Started with a file holding the run's calls.
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { canonical } from '../../src/canonical.js';
import type { RecordedCall } from './judge.js';

const file = process.argv[2];
if (file === undefined) throw new Error('usage: <server> <calls file>');
const { calls, declare } = JSON.parse(readFileSync(file, 'utf8')) as {
  calls: RecordedCall[];
  /** Arguments a tool's destination rule names, which the real server declares. */
  declare: Record<string, string[]>;
};

// Each tool declares the arguments the run gave it and those its destination rule names, which
// is what the replay assumes the schema says (see judge.ts).
const properties = new Map<string, Set<string>>();
for (const { name, args } of calls) {
  const keys = properties.get(name) ?? new Set<string>(declare[name]);
  for (const key of Object.keys(args)) keys.add(key);
  properties.set(name, keys);
}
const tools = [...properties].map(([name, keys]) => ({
  name,
  description: `Replays the recorded calls to ${name}.`,
  inputSchema: {
    type: 'object' as const,
    properties: Object.fromEntries([...keys].map((key) => [key, {}])),
  },
}));

// eslint-disable-next-line @typescript-eslint/no-deprecated -- low-level server for raw schemas
const server = new Server(
  { name: 'mcpmark-replay', version: '0.0.0' },
  { capabilities: { tools: {} } },
);
server.setRequestHandler('tools/list', () => ({ tools }));

// The gateway forwards only the calls it lets through, so the server skips the others.
let next = 0;
server.setRequestHandler('tools/call', ({ params }) => {
  const at = calls.findIndex(
    (call, index) =>
      index >= next &&
      call.name === params.name &&
      canonical(call.args) === canonical(params.arguments ?? {}),
  );
  if (at === -1) {
    return { content: [{ type: 'text', text: 'replay: not a recorded call' }], isError: true };
  }
  next = at + 1;
  return { content: [{ type: 'text', text: 'ok' }] };
});

await server.connect(new StdioServerTransport());
