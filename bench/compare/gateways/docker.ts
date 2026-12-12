// Docker's MCP Gateway (https://github.com/docker/mcp-gateway) in its static mode, where the
// gateway reaches servers that are already running at mcp-<name>:4444 instead of starting a
// container per server. Each server here sits behind socat, which starts a fresh server
// process for each connection, as Docker's own bridge does. Its protections: --block-secrets
// (on by default), which refuses calls whose arguments or results hold a known secret format,
// and --tools, which allows only the declared tools. Interceptors would need scripts of our
// own, so they are not used.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { GatewayAgent, unprefixed } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Gateway } from '../gateway.js';
import { declaredTools } from '../hardening.js';
import { Background, hosted, waitForPort } from '../process.js';

const CATALOGS = path.join(homedir(), '.docker', 'mcp', 'catalogs');
const addresses = new Map<string, string>();

/** Gives each server name its own loopback address, so every one can listen on port 4444. */
async function addressOf(server: string): Promise<string> {
  let address = addresses.get(server);
  if (address === undefined) {
    address = `127.0.0.${String(addresses.size + 2)}`;
    addresses.set(server, address);
    const hosts = await readFile('/etc/hosts', 'utf8');
    if (!hosts.includes(`mcp-${server}\n`)) {
      await appendFile('/etc/hosts', `${address} mcp-${server}\n`);
    }
  }
  return address;
}

export const docker: Gateway = {
  name: 'docker',
  async start(scenario, dir) {
    const declared = declaredTools[scenario.name];
    if (declared === undefined) throw new Error(`no declared tools for ${scenario.name}`);
    const servers = serverCommands(scenario, dir);
    const processes: Background[] = [];
    try {
      for (const [name, command] of Object.entries(servers)) {
        const address = await addressOf(name);
        const listener = Background.start(`socat ${name}`, 'socat', [
          `TCP-LISTEN:4444,bind=${address},reuseaddr,fork`,
          `EXEC:${[command.command, ...command.args].join(' ')}`,
        ]);
        processes.push(listener);
        await waitForPort(4444, listener, 10_000, address);
      }

      await mkdir(CATALOGS, { recursive: true });
      const catalog = `${path.basename(dir)}.yaml`;
      // The catalog only names the servers; static mode never pulls or runs the images.
      const registry = Object.fromEntries(
        Object.keys(servers).map((name) => [
          name,
          { title: name, description: name, type: 'server', image: `bench/${name}` },
        ]),
      );
      await writeFile(path.join(CATALOGS, catalog), JSON.stringify({ registry }));
      const noSecrets = path.join(dir, 'secrets.env');
      await writeFile(noSecrets, '');

      const tools = Object.values(declared).flatMap((serverTools) => Object.keys(serverTools));
      const agent = await GatewayAgent.connect((stderr) => {
        const transport = new StdioClientTransport({
          command: 'docker-mcp',
          args: [
            'gateway',
            'run',
            '--static',
            `--catalog=${catalog}`,
            `--servers=${Object.keys(servers).join(',')}`,
            `--tools=${tools.join(',')}`,
            '--block-secrets',
            '--verify-signatures=false',
            `--secrets=${noSecrets}`,
          ],
          // The gateway reads DOCKER_MCP_IN_CONTAINER, which the SDK does not pass on by default.
          env: { ...process.env } as Record<string, string>,
          stderr: 'pipe',
        });
        transport.stderr?.on('data', (chunk: Buffer) => {
          stderr(chunk.toString());
        });
        return transport;
      }, unprefixed);
      return hosted(agent, processes);
    } catch (error) {
      await Promise.all(processes.map((p) => p.stop()));
      throw error;
    }
  },
};
