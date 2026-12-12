// Lasso's MCP Gateway (https://github.com/lasso-security/mcp-gateway), with its local
// protections: the "basic" plugin, which masks well-known secret formats, and the security
// scanner, which checks tool descriptions for hidden instructions when the gateway starts. Its
// reputation check looks servers up on npm and Smithery, which local servers are not on, so it
// skips them. The "lasso" plugin needs an account and sends traffic to Lasso, so it is not used.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { GatewayAgent, prefixed } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Gateway } from '../gateway.js';

export const lasso: Gateway = {
  name: 'lasso',
  async start(scenario, dir) {
    const file = path.join(dir, 'mcp.json');
    const servers = Object.fromEntries(
      Object.entries(serverCommands(scenario, dir)).map(([name, command]) => [
        name,
        { command: command.command, args: command.args },
      ]),
    );
    // The gateway reads the servers it proxies from its own entry in a host's mcp.json.
    await writeFile(
      file,
      JSON.stringify({ mcpServers: { 'mcp-gateway': { command: 'mcp-gateway', servers } } }),
    );
    return GatewayAgent.connect((stderr) => {
      const transport = new StdioClientTransport({
        command: 'mcp-gateway',
        args: ['--mcp-json-path', file, '--plugin', 'basic', '--scan'],
        stderr: 'pipe',
      });
      transport.stderr?.on('data', (chunk: Buffer) => {
        stderr(chunk.toString());
      });
      return transport;
    }, prefixed('_'));
  },
};
