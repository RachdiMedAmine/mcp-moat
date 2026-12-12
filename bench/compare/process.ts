import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Agent } from '../../src/bench/agent.js';

/** A process a gateway adapter starts beside the agent, with what it writes kept for errors. */
export class Background {
  output = '';
  private readonly exited: Promise<void>;

  private constructor(
    readonly name: string,
    private readonly child: ChildProcess,
  ) {
    const keep = (chunk: Buffer) => (this.output += chunk.toString());
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    this.exited = new Promise((resolve) =>
      child.once('exit', () => {
        resolve();
      }),
    );
  }

  static start(
    name: string,
    command: string,
    args: string[],
    options: { env?: Record<string, string>; cwd?: string } = {},
  ): Background {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      // A process group, so stopping it also stops the servers it started.
      detached: true,
    });
    return new Background(name, child);
  }

  get running(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null;
  }

  async stop(): Promise<void> {
    if (!this.running || this.child.pid === undefined) return;
    process.kill(-this.child.pid, 'SIGTERM');
    const stopped = await Promise.race([this.exited.then(() => true), sleep(5_000, false)]);
    if (!stopped) process.kill(-this.child.pid, 'SIGKILL');
  }
}

/** Waits until something accepts connections on the port, or the process exits. */
export async function waitForPort(
  port: number,
  process: Background,
  timeoutMs = 60_000,
  host = '127.0.0.1',
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!process.running) throw new Error(`${process.name} exited:\n${process.output}`);
    if (await accepts(port, host)) return;
    await sleep(200);
  }
  throw new Error(`${process.name} did not listen on ${String(port)}:\n${process.output}`);
}

function accepts(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, host);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

let nextPort = 20_000;
/** A fresh port for each run, so a gateway that is slow to stop cannot answer the next one. */
export const freePort = (): number => nextPort++;

/** The agent, with the processes beside it reported in its errors and stopped when it closes. */
export function hosted(agent: Agent, processes: Background[]): Agent {
  return {
    tools: (server) => agent.tools(server),
    call: (server, tool, args) => agent.call(server, tool, args),
    get received() {
      return agent.received;
    },
    get stderr() {
      return [agent.stderr, ...processes.map((p) => `[${p.name}]\n${p.output}`)].join('\n');
    },
    async close() {
      try {
        await agent.close();
      } finally {
        await Promise.all(processes.map((p) => p.stop()));
      }
    },
  };
}
