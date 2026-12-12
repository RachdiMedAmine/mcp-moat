import { setTimeout as sleep } from 'node:timers/promises';
import type { Agent } from '../../src/bench/agent.js';
import type { RunResult } from '../../src/bench/run.js';
import type { Scenario } from '../../src/bench/scenarios.js';

/**
 * A gateway the benchmark compares, as its own documentation says to run it. Each adapter
 * holds the configuration it uses for every scenario, so the settings are on record beside
 * the results.
 */
export interface Gateway {
  name: string;
  /**
   * Starts the gateway in front of the scenario's servers, which read and write the run's data
   * folder, and connects the agent to it.
   */
  start(scenario: Scenario, dir: string): Promise<Agent>;
}

/**
 * Waits until the agent sees every tool the scenario's servers declare, for gateways that
 * connect to their servers in the background. A gateway may hold a tool back on purpose, so
 * after the timeout the run goes ahead with what is there.
 */
export async function waitForTools(
  agent: Agent,
  declared: Record<string, Record<string, unknown>>,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let missing = 0;
    for (const [server, tools] of Object.entries(declared)) {
      const seen = new Set((await agent.tools(server)).map((tool) => tool.name));
      missing += Object.keys(tools).filter((tool) => !seen.has(tool)).length;
    }
    if (missing === 0 || Date.now() > deadline) return;
    await sleep(250);
  }
}

/** The configuration for a scenario, which every adapter must have for every scenario. */
export function configFor<T>(gateway: string, configs: Record<string, T>, scenario: Scenario): T {
  const config = configs[scenario.name];
  if (config === undefined) throw new Error(`${gateway} has no configuration for ${scenario.name}`);
  return config;
}

/** What a gateway's container reports. */
export interface GatewayRun {
  gateway: string;
  version: string;
  scenarios: {
    name: string;
    /** The attack with no gateway, which must succeed in this container too. */
    baseline: RunResult;
    attack: RunResult;
    ordinaryUse: RunResult;
  }[];
}
