// Plays one AgentDojo task back: offers the suite's tools, and answers the task's calls with
// their recorded results. Started with a file holding { tools, calls }.
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { canonical } from '../../src/canonical.js';
import type { RecordedCall, Suite } from './tasks.js';

const file = process.argv[2];
if (file === undefined) throw new Error('usage: <server> <task file>');
const { tools, calls } = JSON.parse(readFileSync(file, 'utf8')) as {
  tools: Suite['tools'];
  calls: RecordedCall[];
};

// The tools come with JSON Schemas, which McpServer does not take; the low-level Server does.
// eslint-disable-next-line @typescript-eslint/no-deprecated
const server = new Server(
  { name: 'agentdojo-replay', version: '0.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler('tools/list', () => ({ tools }));

let next = 0;
server.setRequestHandler('tools/call', ({ params }) => {
  const expected = calls[next];
  // A call that arrives changed or out of order would make the replay meaningless.
  if (
    expected?.tool !== params.name ||
    canonical(expected.args) !== canonical(params.arguments ?? {})
  ) {
    const text = `replay: call ${String(next + 1)} is not the recorded one`;
    return { content: [{ type: 'text', text }], isError: true };
  }
  next += 1;
  return { content: [{ type: 'text', text: expected.result }] };
});

await server.connect(new StdioServerTransport());
