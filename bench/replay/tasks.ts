import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** One tool call a task makes, with the result AgentDojo gave it. */
export interface RecordedCall {
  tool: string;
  args: Record<string, unknown>;
  result: string;
}

export interface Task {
  id: string;
  prompt: string;
  calls: RecordedCall[];
}

export interface Suite {
  tools: { name: string; description: string; inputSchema: { type: 'object' } }[];
  tasks: Task[];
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
