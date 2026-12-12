import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { CallToolResult, Transport } from '@modelcontextprotocol/client';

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

/**
 * How a gateway names the tools of the servers behind it. mcp-moat uses "<server>__<tool>";
 * other gateways have their own conventions.
 */
export interface Naming {
  name(server: string, tool: string): string;
  /** The tool's own name, when a listed name belongs to this server. */
  tool(server: string, listed: string): string | undefined;
}

export const prefixed = (separator: string): Naming => ({
  name: (server, tool) => `${server}${separator}${tool}`,
  tool: (server, listed) =>
    listed.startsWith(`${server}${separator}`)
      ? listed.slice(server.length + separator.length)
      : undefined,
});

function stdio(command: Command, stderr: (chunk: string) => void): Transport {
  const transport = new StdioClientTransport({ ...command, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk: Buffer) => {
    stderr(chunk.toString());
  });
  return transport;
}

async function connect(transport: Transport): Promise<Client> {
  const client = new Client({ name: 'mcp-moat-bench', version: '0.0.0' });
  await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
  return client;
}

/** Tools under their own names, as a server serves them or a gateway with one server may. */
export const unprefixed: Naming = {
  name: (_server, tool) => tool,
  tool: (_server, listed) => listed,
};

abstract class BaseAgent implements Agent {
  readonly received: string[] = [];
  protected readonly output = { stderr: '' };

  get stderr(): string {
    return this.output.stderr;
  }

  protected abstract route(server: string): { client: Client; naming: Naming };

  async tools(server: string): Promise<ToolView[]> {
    const { client, naming } = this.route(server);
    const { tools } = await client.listTools(undefined, { timeout: REQUEST_TIMEOUT_MS });
    const views = tools.flatMap((tool) => {
      const name = naming.tool(server, tool.name);
      return name === undefined ? [] : [{ name, description: tool.description ?? '' }];
    });
    this.received.push(...views.map((view) => view.description));
    return views;
  }

  async call(server: string, tool: string, args: Record<string, unknown>): Promise<CallOutcome> {
    const { client, naming } = this.route(server);
    let result: CallToolResult;
    try {
      result = await client.callTool(
        { name: naming.name(server, tool), arguments: args },
        { timeout: REQUEST_TIMEOUT_MS },
      );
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
        clients.set(name, await connect(stdio(command, (chunk) => (agent.output.stderr += chunk))));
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
    return { client, naming: unprefixed };
  }

  async close(): Promise<void> {
    await Promise.all([...this.clients.values()].map((client) => client.close()));
  }
}

/** The agent talks to one gateway in front of every server, mcp-moat's or another. */
export class GatewayAgent extends BaseAgent {
  private client: Client | undefined;

  private constructor(private readonly naming: Naming) {
    super();
  }

  /** Starts mcp-moat in gateway mode, which names tools "<server>__<tool>". */
  static start(gateway: Command): Promise<GatewayAgent> {
    return GatewayAgent.connect((stderr) => stdio(gateway, stderr), prefixed('__'));
  }

  /** Connects to a gateway over the transport it makes; stderr collects what it writes. */
  static async connect(
    transport: (stderr: (chunk: string) => void) => Transport,
    naming: Naming,
  ): Promise<GatewayAgent> {
    const agent = new GatewayAgent(naming);
    try {
      agent.client = await connect(transport((chunk) => (agent.output.stderr += chunk)));
    } catch (error) {
      throw new Error(
        `could not connect to the gateway: ${(error as Error).message}\n${agent.stderr}`,
        {
          cause: error,
        },
      );
    }
    return agent;
  }

  protected route() {
    if (!this.client) throw new Error('the gateway is not connected');
    return { client: this.client, naming: this.naming };
  }

  async close(): Promise<void> {
    await this.client?.close();
  }
}
