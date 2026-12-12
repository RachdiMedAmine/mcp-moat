import type { Transport } from '@modelcontextprotocol/server';
import type { Target } from './config.js';
import { runProxy, type InterceptorFactory } from './proxy.js';
import { isSpawnError } from './stdio.js';
import { openTarget } from './targets.js';

export interface RelayOptions {
  /** Facing the MCP client: stdin and stdout, or one HTTP session. */
  upstream: Transport;
  target: Target;
  interceptor?: InterceptorFactory | undefined;
  log: (line: string) => void;
  /** Called once both sides are up and messages can flow. */
  ready?: () => void;
}

export class ServerStartError extends Error {}

/** Proxies one session between a client and one server, until either side closes. */
export async function runRelay({
  upstream,
  target,
  interceptor,
  log,
  ready,
}: RelayOptions): Promise<void> {
  let startError: Error | undefined;
  try {
    await runProxy({
      client: upstream,
      server: openTarget(target),
      interceptor,
      ready,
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
