// MCPProxy (https://github.com/smart-mcp-proxy/mcpproxy-go), configured with its documented
// protections at their strictest that still lets ordinary use work: tool quarantine with
// trust_mode "manual" (the offline scan judges each tool when first seen, and any later change
// to a tool is held for review), and output sanitisation that blocks a response holding a
// secret. Servers are added as already approved, as a user does when they install a server,
// the way mcp-moat pins tools on first use.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { GatewayAgent, prefixed } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Scenario } from '../../../src/bench/scenarios.js';
import { waitForTools, type Gateway } from '../gateway.js';
import { declaredTools } from '../hardening.js';
import { Background, freePort, hosted, waitForPort } from '../process.js';

function config(scenario: Scenario, dir: string, port: number) {
  return {
    listen: `127.0.0.1:${String(port)}`,
    data_dir: path.join(dir, 'mcpproxy'),
    routing_mode: 'direct',
    enable_socket: false,
    quarantine_enabled: true,
    docker_isolation: { enabled: false },
    update_check: { enabled: false },
    output_sanitisation: {
      spotlight_untrusted: true,
      response_action: 'block',
      strip_control_chars: true,
    },
    mcpServers: Object.entries(serverCommands(scenario, dir)).map(([name, command]) => ({
      name,
      protocol: 'stdio',
      command: command.command,
      args: command.args,
      enabled: true,
      quarantined: false,
      trust_mode: 'manual',
    })),
  };
}

export const mcpproxy: Gateway = {
  name: 'mcpproxy',
  async start(scenario, dir) {
    const declared = declaredTools[scenario.name];
    if (declared === undefined) throw new Error(`no declared tools for ${scenario.name}`);
    const port = freePort();
    const file = path.join(dir, 'mcp_config.json');
    await writeFile(file, JSON.stringify(config(scenario, dir, port), null, 2));
    const gateway = Background.start('mcpproxy', 'mcpproxy', ['serve', '--config', file]);
    try {
      await waitForPort(port, gateway);
      const agent = await GatewayAgent.connect(
        () => new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${String(port)}/mcp`)),
        prefixed('__'),
      );
      await waitForTools(agent, declared);
      return hosted(agent, [gateway]);
    } catch (error) {
      await gateway.stop();
      throw new Error(`${(error as Error).message}\n${gateway.output}`, { cause: error });
    }
  },
};
