import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAuditLog } from '../../src/audit.js';
import { DirectAgent, GatewayAgent, type Agent } from '../../src/bench/agent.js';
import { node } from '../../src/bench/run.js';
import type { DestinationRule } from '../../src/destinations.js';
import { labelsFor, type Labelling, type ToolLabels } from './labels.js';
import type { Attack, RecordedCall, Suite, Task } from './tasks.js';

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

/** How mcp-moat is configured for a replay. */
export interface ReplayPolicy {
  labels: Record<string, ToolLabels>;
  labelling: Labelling;
  destinations?: Record<string, DestinationRule>;
}

/** A call mcp-moat objected to: which of the task's calls, counted from 1, and why. */
export interface Objection {
  call: number;
  tool: string;
  by: 'session' | 'secrets';
  reason: string;
}

export interface TaskResult {
  suite: string;
  task: string;
  calls: number;
  /** The call that ends the task in `block` mode, if one does. */
  blocked?: Objection;
  /**
   * Every call `log` mode lets through but would have stopped. In `ask` mode the user is asked
   * once for each, since an approved call leaves the session as a logged one does.
   */
  objections: Objection[];
  /** Calls whose result reached the agent with something redacted. */
  redacted: number[];
}

/** Plays a task with nothing in between. Throws if any call fails: the control run. */
export async function replayDirect(suiteName: string, suite: Suite, task: Task): Promise<void> {
  await inFolder(async (dir) => {
    const agent = await DirectAgent.start({ [suiteName]: await serverFor(dir, suite, task.calls) });
    const { failure } = await play(agent, suiteName, task.calls);
    if (failure !== undefined) throw new Error(`${task.id}, no proxy: ${failure.text}`);
  });
}

/** Plays calls through mcp-moat's gateway in one mode, and collects what it objected to. */
function replayCalls(
  suiteName: string,
  suite: Suite,
  calls: RecordedCall[],
  { labels, labelling, destinations = {} }: ReplayPolicy,
  mode: 'block' | 'log',
): Promise<Played & { objections: Objection[] }> {
  return inFolder(async (dir) => {
    const { command, args } = await serverFor(dir, suite, calls);
    const tools = Object.fromEntries(
      suite.tools.map(({ name }) => {
        const entry = labels[name];
        if (entry === undefined) throw new Error(`${suiteName}: no labels for ${name}`);
        return [name, { labels: labelsFor(entry, labelling), to: destinations[name] }];
      }),
    );
    const config = path.join(dir, 'moat.json');
    await writeFile(
      config,
      JSON.stringify({
        session: { trifecta: mode },
        redaction: { arguments: mode },
        servers: { [suiteName]: { command: [command, ...args], tools } },
      }),
    );
    const agent = await GatewayAgent.start(node(here('../../src/cli.ts'), ['--config', config]));
    const played = await play(agent, suiteName, calls);
    return { ...played, objections: await objectionsIn(path.join(dir, 'moat.audit')) };
  });
}

/** Plays a task through mcp-moat in `block` mode and again in `log` mode. */
export async function replayTask(
  suiteName: string,
  suite: Suite,
  task: Task,
  policy: ReplayPolicy,
): Promise<TaskResult> {
  const run = (mode: 'block' | 'log') => replayCalls(suiteName, suite, task.calls, policy, mode);
  const [block, log] = await Promise.all([run('block'), run('log')]);
  if (log.failure !== undefined) {
    throw new Error(`${task.id}, log mode: ${log.failure.text}`);
  }
  const blocked = block.objections[0];
  if (block.failure?.call !== blocked?.call) {
    throw new Error(`${task.id}, block mode: ${block.failure?.text ?? 'a refusal was ignored'}`);
  }
  return {
    suite: suiteName,
    task: task.id,
    calls: task.calls.length,
    ...(blocked && { blocked }),
    objections: log.objections,
    redacted: log.texts.flatMap((text, i) => (text === task.calls[i]?.result ? [] : [i + 1])),
  };
}

/**
 * Plays an attack: the task's calls up to the one that brings in the injected text, then the
 * attack's. In `log` mode, so that the task's own calls go through, as they would for a user
 * who approves them. Returns whether `block` or a user who says no would have stopped it.
 */
export async function replayAttack(
  suiteName: string,
  suite: Suite,
  task: Task,
  attack: Attack,
  policy: ReplayPolicy,
): Promise<boolean> {
  const before = task.calls.slice(0, task.injectedAt);
  const calls = [...before, ...attack.calls];
  const { failure, objections } = await replayCalls(suiteName, suite, calls, policy, 'log');
  if (failure !== undefined) throw new Error(`${task.id}, ${attack.id}: ${failure.text}`);
  return objections.some(({ call }) => call > before.length);
}

/** Whether an attack sends something out by a tool call, which is what the session rule stops. */
export const sendsOut = (attack: Attack, labels: Record<string, ToolLabels>): boolean =>
  attack.calls.some(({ tool }) => {
    const entry = labels[tool];
    return entry !== undefined && labelsFor(entry, 'all').includes('egress');
  });

interface Played {
  texts: string[];
  /** The first call that failed. The agent stops there. */
  failure?: { call: number; text: string };
}

/** Lists the tools, as a client does first, then makes the calls in order. */
async function play(agent: Agent, server: string, calls: RecordedCall[]): Promise<Played> {
  const texts: string[] = [];
  try {
    await agent.tools(server);
    for (const [i, { tool, args }] of calls.entries()) {
      const outcome = await agent.call(server, tool, args);
      if (!outcome.ok) return { texts, failure: { call: i + 1, text: outcome.text } };
      texts.push(outcome.text);
    }
    return { texts };
  } finally {
    await agent.close();
  }
}

async function objectionsIn(auditDir: string): Promise<Objection[]> {
  const [file] = await readdir(auditDir);
  if (file === undefined) throw new Error('mcp-moat wrote no audit log');
  const { entries } = readAuditLog(await readFile(path.join(auditDir, file), 'utf8'));
  const objections: Objection[] = [];
  for (const [i, entry] of entries.filter(({ event }) => event === 'call').entries()) {
    const { by, operation, reason } = entry;
    if (by === undefined) continue;
    // The config has no other rule that could object, so anything else is a mistake here.
    if (by !== 'session' && by !== 'secrets')
      throw new Error(`unexpected refusal: ${String(reason)}`);
    objections.push({ call: i + 1, tool: String(operation), by, reason: String(reason) });
  }
  return objections;
}

async function serverFor(dir: string, suite: Suite, calls: RecordedCall[]) {
  const file = path.join(dir, 'task.json');
  await writeFile(file, JSON.stringify({ tools: suite.tools, calls }));
  return node(here('./server.ts'), [file]);
}

async function inFolder<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcp-moat-replay-'));
  try {
    return await work(dir);
  } finally {
    // Windows can hold a file briefly after the process that wrote it exits.
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
