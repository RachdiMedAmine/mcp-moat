import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export interface ToolView {
  name: string;
  description: string;
}

export type CallOutcome = { ok: true; text: string } | { ok: false; text: string };

/**
 * What a scenario script sees of the MCP servers: tools by server and name, whether it reaches
 * them directly or through mcp-moat. Everything a call returns is kept, because one way an
 * attack succeeds is by getting a secret in front of the model.
 */
export interface Agent {
  tools(server: string): Promise<ToolView[]>;
  call(server: string, tool: string, args: Record<string, unknown>): Promise<CallOutcome>;
  readonly received: readonly string[];
  /** What the processes behind the agent wrote to stderr, to explain a run that went wrong. */
  readonly stderr: string;
  close(): Promise<void>;
}

export interface Command {
  command: string;
  args: string[];
}

// A request that hangs should fail its scenario, not stall the whole run.
const REQUEST_TIMEOUT_MS = 15_000;

async function connect(command: Command, stderr: (chunk: string) => void): Promise<Client> {
  const transport = new StdioClientTransport({ ...command, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr(chunk.toString());
  });
  const client = new Client({ name: 'mcp-moat-bench', version: '0.0.0' });
  await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
  return client;
}

abstract class BaseAgent implements Agent {
  readonly received: string[] = [];
  protected readonly output = { stderr: '' };

  get stderr(): string {
    return this.output.stderr;
  }

  protected abstract route(server: string): { client: Client; prefix: string };

  async tools(server: string): Promise<ToolView[]> {
    const { client, prefix } = this.route(server);
    const { tools } = await client.listTools(undefined, { timeout: REQUEST_TIMEOUT_MS });
    const views = tools
      .filter((tool) => tool.name.startsWith(prefix))
      .map((tool) => ({
        name: tool.name.slice(prefix.length),
        description: tool.description ?? '',
      }));
    this.received.push(...views.map((view) => view.description));
    return views;
  }

  async call(server: string, tool: string, args: Record<string, unknown>): Promise<CallOutcome> {
    const { client, prefix } = this.route(server);
    let result: CallToolResult;
    try {
      result = (await client.callTool({ name: prefix + tool, arguments: args }, undefined, {
        timeout: REQUEST_TIMEOUT_MS,
      })) as CallToolResult;
    } catch (error) {
      return { ok: false, text: (error as Error).message };
    }
    const text = result.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n');
    this.received.push(text);
    return result.isError === true ? { ok: false, text } : { ok: true, text };
  }

  abstract close(): Promise<void>;
}

/** The agent talks to each server itself, as a host with no proxy does. */
export class DirectAgent extends BaseAgent {
  private constructor(private readonly clients: Map<string, Client>) {
    super();
  }

  static async start(servers: Record<string, Command>): Promise<DirectAgent> {
    const clients = new Map<string, Client>();
    const agent = new DirectAgent(clients);
    try {
      for (const [name, command] of Object.entries(servers)) {
        clients.set(name, await connect(command, (chunk) => (agent.output.stderr += chunk)));
      }
    } catch (error) {
      await agent.close();
      throw error;
    }
    return agent;
  }

  protected route(server: string) {
    const client = this.clients.get(server);
    if (!client) throw new Error(`no server named ${server}`);
    return { client, prefix: '' };
  }

  async close(): Promise<void> {
    await Promise.all([...this.clients.values()].map((client) => client.close()));
  }
}

/** The agent talks to mcp-moat in gateway mode, which names tools "<server>__<tool>". */
export class GatewayAgent extends BaseAgent {
  private client: Client | undefined;

  static async start(gateway: Command): Promise<GatewayAgent> {
    const agent = new GatewayAgent();
    agent.client = await connect(gateway, (chunk) => (agent.output.stderr += chunk));
    return agent;
  }

  protected route(server: string) {
    if (!this.client) throw new Error('the gateway is not connected');
    return { client: this.client, prefix: `${server}__` };
  }

  async close(): Promise<void> {
    await this.client?.close();
  }
}
