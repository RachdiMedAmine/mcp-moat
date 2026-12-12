import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// Tests run the TypeScript sources directly; tsx is registered in every spawned process.
const TSX = ['--import', 'tsx'];

export const fixtureServer = (name: string): string[] => [
  process.execPath,
  ...TSX,
  `test/fixtures/${name}.ts`,
];

export const everythingServer = (): string[] => [
  process.execPath,
  'node_modules/@modelcontextprotocol/server-everything/dist/index.js',
  'stdio',
];

export function proxyArgs(moatArgs: string[], server: string[]): string[] {
  return [...TSX, 'src/cli.ts', ...moatArgs, '--', ...server];
}

/** mcp-moat's own arguments, with no server command after them. */
export const moatArgs = (args: string[]): string[] => [...TSX, 'src/cli.ts', ...args];

export interface Started {
  child: ChildProcessWithoutNullStreams;
  /** The first match of the pattern the caller waited for. */
  match: RegExpExecArray;
  output: () => string;
  stop: () => Promise<void>;
}

/**
 * Starts a process and waits until its stdout or stderr matches `ready`, such as the line a
 * server prints once it listens. Rejects if the process exits first.
 */
export async function startProcess(
  args: string[],
  ready: RegExp,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Started> {
  const child = spawn(process.execPath, args, { env });
  let output = '';
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => {
      resolve();
    }),
  );
  const match = await new Promise<RegExpExecArray>((resolve, reject) => {
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const found = ready.exec(output);
      if (found) resolve(found);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    void exited.then(() => {
      reject(new Error(`exited before it was ready:\n${output}`));
    });
  });
  return {
    child,
    match,
    output: () => output,
    stop: async () => {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}

/** An SDK client transport that talks to the real server through mcp-moat. */
export function proxiedTransport(moatArgs: string[], server: string[]): StdioClientTransport {
  return new StdioClientTransport({
    command: process.execPath,
    args: proxyArgs(moatArgs, server),
    stderr: 'pipe',
  });
}

/**
 * Drives mcp-moat over raw stdio, for tests that need to see exact messages, stderr and exit
 * behaviour rather than what the SDK makes of them.
 */
export class RawSession {
  readonly child: ChildProcessWithoutNullStreams;
  readonly exited: Promise<number | null>;
  stderr = '';
  private readonly lines: string[] = [];
  private waiter: (() => void) | undefined;

  constructor(moatArgs: string[], server: string[], env: NodeJS.ProcessEnv = process.env) {
    this.child = spawn(process.execPath, proxyArgs(moatArgs, server), { env });
    this.exited = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.stderr.setEncoding('utf8').on('data', (chunk: string) => (this.stderr += chunk));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      this.lines.push(line);
      this.waiter?.();
    });
  }

  send(message: object): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async next(): Promise<unknown> {
    while (this.lines.length === 0) {
      await new Promise<void>((resolve) => (this.waiter = resolve));
    }
    return JSON.parse(this.lines.shift() ?? '') as unknown;
  }

  async request(message: object): Promise<unknown> {
    this.send(message);
    return this.next();
  }
}

/** An SDK client transport to mcp-moat running as a gateway over a policy file. */
export function gatewayTransport(
  configPath: string,
  env: Record<string, string> = {},
): StdioClientTransport {
  return new StdioClientTransport({
    command: process.execPath,
    args: [...TSX, 'src/cli.ts', '--config', configPath],
    env: { ...getDefaultEnvironment(), ...env },
    stderr: 'pipe',
  });
}
