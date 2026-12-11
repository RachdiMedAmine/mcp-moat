import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { runProxy, type InterceptorFactory } from './proxy.js';

export interface StdioProxyOptions {
  command: string;
  args: string[];
  interceptor?: InterceptorFactory | undefined;
  log: (line: string) => void;
}

export class ServerStartError extends Error {}

export async function runStdioProxy({
  command,
  args,
  interceptor,
  log,
}: StdioProxyOptions): Promise<void> {
  const server = serverTransport(command, args);
  const client = clientTransport();

  let startError: Error | undefined;
  try {
    await runProxy({
      client,
      server,
      interceptor,
      onError: (side, error) => {
        // On Windows, cross-spawn (used by the SDK) runs commands through cmd.exe, so a missing
        // command still "spawns" and the ENOENT arrives later as an error event.
        if (side === 'server' && isSpawnError(error)) startError = error;
        log(`${side} side: ${error.message}`);
      },
    });
  } catch (error) {
    throw new ServerStartError(String(error));
  }
  if (startError) throw new ServerStartError(startError.message);
}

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

function isSpawnError(error: Error): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'EACCES';
}

function inheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}
