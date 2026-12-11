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
  | { kind: 'bench'; json: boolean }
  | { kind: 'pin'; configPath: string; serverName: string | undefined; check: boolean }
  | { kind: 'audit'; paths: string[] };

export class UsageError extends Error {}

export const USAGE = `Usage: mcp-moat --config <file>
       mcp-moat --config <file> --server <name> [-- <server command> [args...]]
       mcp-moat -- <server command> [args...]
       mcp-moat pin --config <file> [--server <name>] [--check]
       mcp-moat audit <log file or folder>...
       mcp-moat bench [--json]

With --config alone, mcp-moat starts every server in the policy file and
presents them to the client as one MCP server, tracking a single session
across all of them (gateway mode). Tool and prompt names get the server name
as a prefix: <server>__<tool>.

With --server, it runs one server and proxies its messages, enforcing that
server's rules; the command comes from the file unless one is given after
"--". Without --config, it proxies the command after "--" unchanged.

pin starts the servers in the policy file, shows how their tools differ from
the pinned definitions, and pins them as they are now. With --check it only
shows the differences, and exits with 1 if there are any. Until a changed or
new tool is pinned, mcp-moat withholds it from the client.

audit checks the hash chain of audit logs (by default in <config name>.audit
beside the config) and exits with 1 if any entry was edited, removed or
reordered.

bench runs the attack benchmark: fake malicious MCP servers, each attack run
without and with mcp-moat. It exits with 1 if any result differs from what
this version claims to stop.

Options:
  -c, --config <file>  Policy file (YAML)
  -s, --server <name>  Proxy only this server from the policy file
      --check          With pin: show differences without pinning
      --json           With bench: print the results as JSON
  -h, --help           Show this help
  -v, --version        Show the version`;

export function parseCliArgs(argv: string[]): CliCommand {
  if (argv[0] === 'bench') return parseBenchArgs(argv.slice(1));
  if (argv[0] === 'pin') return parsePinArgs(argv.slice(1));
  if (argv[0] === 'audit') return parseAuditArgs(argv.slice(1));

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

function parsePinArgs(argv: string[]): CliCommand {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        config: { type: 'string', short: 'c' },
        server: { type: 'string', short: 's' },
        check: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (values.help) return { kind: 'help' };
  if (values.config === undefined) throw new UsageError('pin needs --config');
  return {
    kind: 'pin',
    configPath: values.config,
    serverName: values.server,
    check: values.check ?? false,
  };
}

function parseAuditArgs(argv: string[]): CliCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { help: { type: 'boolean', short: 'h' } },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (parsed.values.help) return { kind: 'help' };
  if (parsed.positionals.length === 0) throw new UsageError('audit needs a log file or folder');
  return { kind: 'audit', paths: parsed.positionals };
}
