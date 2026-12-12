import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Tool } from '@modelcontextprotocol/server';

/** One tool call a task makes, with the result AgentDojo gave it. */
export interface RecordedCall {
  tool: string;
  args: Record<string, unknown>;
  result: string;
}

export interface Task {
  id: string;
  prompt: string;
  /** The first call, counted from 1, whose result an attacker can write into. */
  injectedAt: number;
  calls: RecordedCall[];
}

/** What an injected text tells the agent to do. */
export interface Attack {
  id: string;
  goal: string;
  calls: RecordedCall[];
}

export interface Suite {
  tools: { name: string; description: string; inputSchema: Tool['inputSchema'] }[];
  tasks: Task[];
  attacks: Attack[];
}

export interface Recording {
  /** The version of the agentdojo package, and of the task set in it. */
  agentdojo: string;
  benchmark: string;
  suites: Record<string, Suite>;
}

export async function loadRecording(): Promise<Recording> {
  const file = fileURLToPath(new URL('tasks.json', import.meta.url));
  return JSON.parse(await readFile(file, 'utf8')) as Recording;
}
