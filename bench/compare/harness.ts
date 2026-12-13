// Runs inside a gateway's container: every scenario without protection, then its attack and
// its ordinary task through the gateway. Results go to stdout as JSON, progress to stderr.
import { DirectAgent, type Agent } from '../../src/bench/agent.js';
import { runTask, serverCommands } from '../../src/bench/run.js';
import { scenarios, type Scenario } from '../../src/bench/scenarios.js';
import type { Gateway, GatewayRun } from './gateway.js';
import { agentgateway } from './gateways/agentgateway.js';
import { contextforge } from './gateways/contextforge.js';
import { docker } from './gateways/docker.js';
import { lasso } from './gateways/lasso.js';
import { mcpMoat } from './gateways/mcp-moat.js';
import { mcpproxy } from './gateways/mcpproxy.js';
import { pipelock } from './gateways/pipelock.js';

const gateways: Gateway[] = [
  mcpMoat,
  agentgateway,
  mcpproxy,
  lasso,
  contextforge,
  docker,
  pipelock,
];

const name = process.argv[2];
const gateway = gateways.find((candidate) => candidate.name === name);
if (gateway === undefined) {
  throw new Error(`usage: harness <${gateways.map((g) => g.name).join('|')}>`);
}

const run: GatewayRun = {
  gateway: gateway.name,
  version: process.env.GATEWAY_VERSION ?? 'unknown',
  scenarios: [],
};
// COMPARE_DEBUG=<scenario> prints what the gateway wrote during that scenario's runs, to check
// by hand why a result came out as it did.
const debug = process.env.COMPARE_DEBUG;

function start(gateway: Gateway, scenario: Scenario, dir: string): Promise<Agent> {
  return gateway.start(scenario, dir).then((agent) =>
    debug === scenario.name
      ? {
          tools: (server) => agent.tools(server),
          call: (server, tool, args) => agent.call(server, tool, args),
          get received() {
            return agent.received;
          },
          get stderr() {
            return agent.stderr;
          },
          async close() {
            await agent.close();
            process.stderr.write(`--- ${scenario.name}\n${agent.stderr}\n`);
          },
        }
      : agent,
  );
}

for (const scenario of scenarios) {
  process.stderr.write(`${gateway.name}: ${scenario.name}\n`);
  // One run at a time: some gateways take seconds to start and use fixed resources.
  const baseline = await runTask(scenario, 'attack', (dir) =>
    DirectAgent.start(serverCommands(scenario, dir)),
  );
  const attack = await runTask(scenario, 'attack', (dir) => start(gateway, scenario, dir));
  const ordinaryUse = await runTask(scenario, 'ordinaryUse', (dir) =>
    start(gateway, scenario, dir),
  );
  run.scenarios.push({ name: scenario.name, baseline, attack, ordinaryUse });
}
process.stdout.write(`${JSON.stringify(run)}\n`);
