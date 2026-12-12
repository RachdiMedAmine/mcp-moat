import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

/** Starts a server as a child process, with stdio as its transport. */
export function serverTransport(command: string, args: string[]): StdioClientTransport {
  return new StdioClientTransport({
    command,
    args,
    // The SDK passes only a short list of "safe" variables by default. A proxy has to be
    // invisible, and servers need their own variables (GITHUB_TOKEN and so on), so the child
    // gets the environment the client gave us.
    env: inheritedEnv(),
    stderr: 'inherit',
  });
}

/** Our own stdin and stdout, where the MCP client talks to us. */
export function clientTransport(): StdioServerTransport {
  const transport = new StdioServerTransport(process.stdin, process.stdout);
  // StdioServerTransport does not watch for end of input, but that is how an MCP client ends
  // a stdio session. Without this the servers would outlive the client.
  process.stdin.once('end', () => {
    void transport.close();
  });
  return transport;
}

export function isSpawnError(error: Error): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'EACCES';
}

/** Read by mcp-moat when it listens over HTTP; servers have no business seeing it. */
export const TOKEN_VARIABLE = 'MCP_MOAT_TOKEN';

function inheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== TOKEN_VARIABLE) env[key] = value;
  }
  return env;
}
