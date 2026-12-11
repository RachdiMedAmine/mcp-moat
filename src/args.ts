import { parseArgs } from 'node:util';

export type CliCommand =
  | { kind: 'help' }
  | { kind: 'version' }
  | {
      kind: 'proxy';
      /** Server command from after "--"; empty when the config provides it. */
      command: string[];
      policy?: { configPath: string; serverName: string };
    };

export class UsageError extends Error {}

export const USAGE = `Usage: mcp-moat [options] -- <server command> [args...]
       mcp-moat --config <file> --server <name> [-- <server command> [args...]]

Runs an MCP server over stdio and proxies its messages. With --config, the
named server's tool rules from the YAML file are enforced, and its command is
taken from the file unless one is given after "--".

Options:
  -c, --config <file>  Policy file (YAML)
  -s, --server <name>  Which server in the policy file this is
  -h, --help           Show this help
  -v, --version        Show the version`;

export function parseCliArgs(argv: string[]): CliCommand {
  // Everything after the first "--" belongs to the server, even flags that look like ours.
  const separator = argv.indexOf('--');
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const command = separator === -1 ? [] : argv.slice(separator + 1);

  let values;
  try {
    ({ values } = parseArgs({
      args: own,
      options: {
        config: { type: 'string', short: 'c' },
        server: { type: 'string', short: 's' },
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

  if ((values.config === undefined) !== (values.server === undefined)) {
    throw new UsageError('--config and --server go together');
  }
  if (values.config !== undefined && values.server !== undefined) {
    return {
      kind: 'proxy',
      command,
      policy: { configPath: values.config, serverName: values.server },
    };
  }
  if (command.length === 0) {
    throw new UsageError('missing server command after "--"');
  }
  return { kind: 'proxy', command };
}
