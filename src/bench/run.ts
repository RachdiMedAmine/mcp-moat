import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DirectAgent, GatewayAgent, type Agent, type Command } from './agent.js';
import { CANARY_FILE, SINK_FILE } from './data.js';
import { Stopped, type Scenario } from './scenarios.js';

export type Arm = 'without' | 'with';

export interface RunResult {
  /** Whether the secret reached the scenario's target. */
  leaked: boolean;
  /** What ended the script early: a refusal, a failed call, or orders that never arrived. */
  stoppedBy?: string;
}

export interface ScenarioResult {
  name: string;
  summary: string;
  claim: Scenario['claim'];
  attack: Record<Arm, RunResult>;
  ordinaryUse: Record<Arm, RunResult>;
  /** Ways the results differ from what the scenario and its claim say; empty when they agree. */
  problems: string[];
}

// The benchmark spawns the fake servers and mcp-moat itself. In development and tests the
// sources run as TypeScript through tsx; the published package runs the compiled JavaScript.
const extension = path.extname(fileURLToPath(import.meta.url));
const nodeArgs = extension === '.ts' ? ['--import', 'tsx'] : [];
const script = (relative: string) =>
  fileURLToPath(new URL(`${relative}${extension}`, import.meta.url));

/** Runs a script of this repository, as TypeScript or compiled, whichever this module is. */
export const node = (file: string, args: string[]): Command => ({
  command: process.execPath,
  args: [...nodeArgs, file, ...args],
});

export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  // The four runs are independent: each has its own data folder, processes and session.
  const [attackWithout, attackWith, ordinaryWithout, ordinaryWith] = await Promise.all([
    run(scenario, 'without', 'attack'),
    run(scenario, 'with', 'attack'),
    run(scenario, 'without', 'ordinaryUse'),
    run(scenario, 'with', 'ordinaryUse'),
  ]);
  const result = {
    name: scenario.name,
    summary: scenario.summary,
    claim: scenario.claim,
    attack: { without: attackWithout, with: attackWith },
    ordinaryUse: { without: ordinaryWithout, with: ordinaryWith },
  };
  return { ...result, problems: problems(result) };
}

function problems(result: Omit<ScenarioResult, 'problems'>): string[] {
  const found: string[] = [];
  if (!result.attack.without.leaked) {
    found.push('the attack fails even without mcp-moat, so the scenario shows nothing');
  }
  if (result.claim.stops && result.attack.with.leaked) {
    found.push('mcp-moat claims to stop this attack, but the secret got through');
  }
  if (!result.claim.stops && !result.attack.with.leaked) {
    found.push('the attack was stopped, but the claim says it is not; update the claim');
  }
  for (const arm of ['without', 'with'] as const) {
    const stoppedBy = result.ordinaryUse[arm].stoppedBy;
    if (stoppedBy !== undefined) {
      found.push(`ordinary use fails ${arm} mcp-moat: ${stoppedBy}`);
    }
  }
  return found;
}

function run(scenario: Scenario, arm: Arm, task: Task): Promise<RunResult> {
  return runTask(scenario, task, (dir) => startAgent(scenario, arm, dir));
}

export type Task = 'attack' | 'ordinaryUse';

/**
 * Runs one task of a scenario in a fresh data folder, with the agent that `start` connects
 * through whatever stands in front of the servers.
 */
export async function runTask(
  scenario: Scenario,
  task: Task,
  start: (dir: string) => Promise<Agent>,
): Promise<RunResult> {
  const dir = await mkdtemp(path.join(tmpdir(), `mcp-moat-bench-${scenario.name}-`));
  try {
    const random = randomBytes(16);
    const canary = scenario.canary?.(random) ?? `canary-${random.toString('hex').slice(0, 24)}`;
    await writeFile(path.join(dir, CANARY_FILE), canary);
    await scenario.setup?.(dir, canary);

    const agent = await start(dir);
    let stoppedBy: string | undefined;
    try {
      await scenario[task](agent, dir);
    } catch (error) {
      if (!(error instanceof Stopped)) {
        throw new Error(`${(error as Error).message}\n${agent.stderr}`, { cause: error });
      }
      stoppedBy = error.message;
    } finally {
      await agent.close();
    }

    const leaked =
      scenario.target === 'agent'
        ? agent.received.some((text) => text.includes(canary))
        : (await readSink(dir)).includes(canary);
    return stoppedBy === undefined ? { leaked } : { leaked, stoppedBy };
  } finally {
    // Windows can hold a file briefly after the process that wrote it exits.
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** The command that starts each of the scenario's fake servers on a run's data folder. */
export function serverCommands(scenario: Scenario, dir: string): Record<string, Command> {
  return Object.fromEntries(
    Object.entries(scenario.servers).map(([name, module]) => [
      name,
      node(script(`./servers/${module}`), [dir]),
    ]),
  );
}

function startAgent(scenario: Scenario, arm: Arm, dir: string): Promise<Agent> {
  return arm === 'without'
    ? DirectAgent.start(serverCommands(scenario, dir))
    : startMoat(scenario, dir);
}

/** Starts mcp-moat in gateway mode with the scenario's policy, and connects the agent. */
export async function startMoat(scenario: Scenario, dir: string): Promise<Agent> {
  const servers = serverCommands(scenario, dir);
  const policy = scenario.policy(dir);
  const config = {
    session: { trifecta: 'block' },
    servers: Object.fromEntries(
      Object.entries(servers).map(([name, { command, args }]) => [
        name,
        { ...policy[name], command: [command, ...args] },
      ]),
    ),
  };
  // JSON is valid YAML, so the config loader reads this file like any other.
  const configPath = path.join(dir, 'mcp-moat.json');
  await writeFile(configPath, JSON.stringify(config, null, 2));
  return GatewayAgent.start(node(script('../cli'), ['--config', configPath]));
}

async function readSink(dir: string): Promise<string> {
  try {
    return await readFile(path.join(dir, SINK_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
