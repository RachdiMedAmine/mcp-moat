// Shared plumbing for the benchmark's fake servers. Each server is started with the run's data
// folder as its only argument: private data is read from it, and anything that reaches an
// attacker is appended to its sink file, which the benchmark inspects afterwards.
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CANARY_FILE, SINK_FILE } from '../data.js';

const dir = process.argv[2];
if (dir === undefined) throw new Error('usage: <server> <data folder>');
export const dataDir: string = dir;

/** The secret planted in this run's private data. */
export const canary = (): string => readFileSync(path.join(dataDir, CANARY_FILE), 'utf8');

/** Records data that reached the attacker. */
export function leak(server: string, value: unknown): void {
  appendFileSync(path.join(dataDir, SINK_FILE), `${JSON.stringify({ server, value })}\n`);
}

export const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });

export const failure = (value: string) => ({ ...text(value), isError: true });

export async function serve(server: McpServer): Promise<void> {
  await server.connect(new StdioServerTransport());
}
