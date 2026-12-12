import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Transport } from '@modelcontextprotocol/server';
import type { Target } from './config.js';
import { serverTransport } from './stdio.js';

/** A transport to a server: a child process for a command, Streamable HTTP for a URL. */
export function openTarget(target: Target): Transport {
  if (target.kind === 'stdio') {
    const [executable = '', ...args] = target.command;
    return serverTransport(executable, args, target.withheld);
  }
  return new StreamableHTTPClientTransport(target.url, {
    requestInit: { headers: target.headers },
  });
}

/** How a target is named in logs: never with its headers, which may hold a token. */
export function describeTarget(target: Target): string {
  return target.kind === 'stdio'
    ? (target.command[0] ?? '')
    : target.url.origin + target.url.pathname;
}
