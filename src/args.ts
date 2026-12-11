import { parseArgs } from 'node:util';

export type CliCommand =
  { kind: 'help' } | { kind: 'version' } | { kind: 'proxy'; command: string; args: string[] };

export class UsageError extends Error {}

export const USAGE = `Usage: mcp-moat [options] -- <server command> [args...]

Runs an MCP server over stdio and proxies its messages.

Options:
  -h, --help     Show this help
  -v, --version  Show the version`;

export function parseCliArgs(argv: string[]): CliCommand {
  // Everything after the first "--" belongs to the server, even flags that look like ours.
  const separator = argv.indexOf('--');
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const server = separator === -1 ? [] : argv.slice(separator + 1);

  let values;
  try {
    ({ values } = parseArgs({
      args: own,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }

  if (values.help) return { kind: 'help' };
  if (values.version) return { kind: 'version' };

  const [command, ...args] = server;
  if (command === undefined) {
    throw new UsageError('missing server command after "--"');
  }
  return { kind: 'proxy', command, args };
}
