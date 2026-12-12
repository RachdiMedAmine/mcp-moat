import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';

/**
 * Starts a server as a child process, with stdio as its transport. `withheld` names variables
 * that are another server's business.
 */
export function serverTransport(
  command: string,
  args: string[],
  withheld: string[] = [],
): StdioClientTransport {
  return new StdioClientTransport({
    command,
    args,
    // The SDK passes only a short list of "safe" variables by default. A proxy has to be
    // invisible, and servers need their own variables (GITHUB_TOKEN and so on), so the child
    // gets the environment the client gave us.
    env: inheritedEnv([TOKEN_VARIABLE, ...withheld]),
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

function inheritedEnv(withheld: string[]): Record<string, string> {
  // Windows ignores case in variable names.
  const key = (name: string) => (process.platform === 'win32' ? name.toUpperCase() : name);
  const left = new Set(withheld.map(key));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !left.has(key(name))) env[name] = value;
  }
  return env;
}
