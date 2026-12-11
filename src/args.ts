import { parseArgs } from 'node:util';

export type CliCommand =
  | { kind: 'help' }
  | { kind: 'version' }
  | {
      kind: 'proxy';
      /** Server command from after "--"; empty when the config provides it. */
      command: string[];
      policy?: { configPath: string; serverName: string };
    }
  | { kind: 'gateway'; configPath: string }
  | { kind: 'bench'; json: boolean };

export class UsageError extends Error {}

export const USAGE = `Usage: mcp-moat --config <file>
       mcp-moat --config <file> --server <name> [-- <server command> [args...]]
       mcp-moat -- <server command> [args...]
       mcp-moat bench [--json]

With --config alone, mcp-moat starts every server in the policy file and
presents them to the client as one MCP server, tracking a single session
across all of them (gateway mode). Tool and prompt names get the server name
as a prefix: <server>__<tool>.

With --server, it runs one server and proxies its messages, enforcing that
server's rules; the command comes from the file unless one is given after
"--". Without --config, it proxies the command after "--" unchanged.

bench runs the attack benchmark: fake malicious MCP servers, each attack run
without and with mcp-moat. It exits with 1 if any result differs from what
this version claims to stop.

Options:
  -c, --config <file>  Policy file (YAML)
  -s, --server <name>  Proxy only this server from the policy file
      --json           With bench: print the results as JSON
  -h, --help           Show this help
  -v, --version        Show the version`;

export function parseCliArgs(argv: string[]): CliCommand {
  if (argv[0] === 'bench') return parseBenchArgs(argv.slice(1));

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

  if (values.server !== undefined && values.config === undefined) {
    throw new UsageError('--server needs --config');
  }
  if (values.config !== undefined && values.server === undefined) {
    if (command.length > 0) {
      throw new UsageError('a command after "--" needs --server, to say which server it runs');
    }
    return { kind: 'gateway', configPath: values.config };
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

function parseBenchArgs(argv: string[]): CliCommand {
  try {
    const { values } = parseArgs({
      args: argv,
      options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
      strict: true,
      allowPositionals: false,
    });
    return values.help ? { kind: 'help' } : { kind: 'bench', json: values.json ?? false };
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}
