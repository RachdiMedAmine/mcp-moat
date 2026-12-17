import { parseArgs } from 'node:util';
import type { InitOptions } from './init-command.js';
import type { LogsOptions } from './logs-command.js';

/** Where to serve clients over Streamable HTTP instead of stdin and stdout. */
export interface ListenAddress {
  host: string;
  port: number;
}

export type CliCommand =
  | { kind: 'help' }
  | { kind: 'version' }
  | {
      kind: 'proxy';
      /** Server command from after "--"; empty when the config provides it. */
      command: string[];
      policy?: { configPath: string; serverName: string };
      listen?: ListenAddress;
    }
  | { kind: 'gateway'; configPath: string; listen?: ListenAddress }
  | ({ kind: 'init' } & InitOptions)
  | { kind: 'bench'; json: boolean }
  | { kind: 'pin'; configPath: string; serverName: string | undefined; check: boolean }
  | { kind: 'audit'; paths: string[]; key: string | undefined }
  | ({ kind: 'logs' } & LogsOptions);

export class UsageError extends Error {}

export const USAGE = `Usage: mcp-moat --config <file> [--listen <host:port>]
       mcp-moat --config <file> --server <name> [--listen <host:port>] [-- <command> [args...]]
       mcp-moat [--listen <host:port>] -- <server command> [args...]
       mcp-moat init [--config <file>] [--folder <path> [--write]] [--trust <owner/repo>]... <pack>...
       mcp-moat pin --config <file> [--server <name>] [--check]
       mcp-moat audit [--key <fingerprint>] <log file or folder>...
       mcp-moat logs (--config <file> | <log file or folder>...) [filters] [--json]
       mcp-moat bench [--json]

With --config alone, mcp-moat starts every server in the policy file and
presents them to the client as one MCP server, tracking a single session
across all of them (gateway mode). Tool and prompt names get the server name
as a prefix: <server>__<tool>.

With --server, it runs one server and proxies its messages, enforcing that
server's rules; the command comes from the file unless one is given after
"--". Without --config, it proxies the command after "--" unchanged. A server
in the file can be remote: a url, reached over Streamable HTTP, in place of a
command.

With --listen, clients connect over Streamable HTTP at http://<host:port>/mcp
instead of stdin and stdout, and each client session gets its own servers,
session tracking and audit log. The address must be on this machine, and
clients must send the token in MCP_MOAT_TOKEN as "Authorization: Bearer".

init writes a policy file (moat.yaml by default) from reviewed packs: filesystem,
github, notion and playwright. Each pack says what every tool of one version of a
server may do, and denies the rest. filesystem needs --folder, the folder the
agent may read; with --write it may also write there, except in places that
run code. With github, --trust names a repository of yours that no stranger
can read: writes to it then need no question. init asks GitHub, and refuses a
public one. At a terminal, init offers both for this folder and its
repository. An existing file is never overwritten.

pin starts the servers in the policy file, shows how their tools differ from
the pinned definitions, and pins them as they are now. With --check it only
shows the differences, and exits with 1 if there are any. Until a changed or
new tool is pinned, mcp-moat withholds it from the client.

audit checks the hash chain of audit logs (by default in <config name>.audit
beside the config) and the signature of each entry, and exits with 1 if any
entry was edited, removed or reordered. It shows the fingerprint of the key
that signed each log. With --key, every log must be signed by the key with
that fingerprint.

logs shows the entries of audit logs, oldest first across sessions, verifying
each log as it reads it. Filters: --session <id or start of one>, --server
<name>, --decision <forwarded|refused|asked|approved|declined|redacted|logged|
withheld|allowed>,
--event <start|call|answer|observed|redacted|pinned|pin-change|end>, --since and
--until <2026-12-12, 2026-12-12T09:30Z, or a span back from now: 30m, 12h, 7d>.
With --json it prints the matching entries as stored, one per line. It exits
with 1 if a log is broken; entries from the break on are not shown.

bench runs the attack benchmark: fake malicious MCP servers, each attack run
without and with mcp-moat. It exits with 1 if any result differs from what
this version claims to stop.

Options:
  -c, --config <file>  Policy file (YAML)
  -s, --server <name>  Proxy only this server from the policy file
  -l, --listen <addr>  Serve clients over HTTP on host:port, e.g. 127.0.0.1:8931
      --folder <path>  With init: the folder the filesystem pack may read
      --trust <repo>   With init: a private GitHub repository to trust, as owner/name
      --write          With init: let the agent write in --folder
      --check          With pin: show differences without pinning
      --json           With bench or logs: print JSON
  -h, --help           Show this help
  -v, --version        Show the version`;

export function parseCliArgs(argv: string[]): CliCommand {
  if (argv[0] === 'bench') return parseBenchArgs(argv.slice(1));
  if (argv[0] === 'init') return parseInitArgs(argv.slice(1));
  if (argv[0] === 'pin') return parsePinArgs(argv.slice(1));
  if (argv[0] === 'audit') return parseAuditArgs(argv.slice(1));
  if (argv[0] === 'logs') return parseLogsArgs(argv.slice(1));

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
        listen: { type: 'string', short: 'l' },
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

  const listen = values.listen === undefined ? {} : { listen: parseListen(values.listen) };
  if (values.server !== undefined && values.config === undefined) {
    throw new UsageError('--server needs --config');
  }
  if (values.config !== undefined && values.server === undefined) {
    if (command.length > 0) {
      throw new UsageError('a command after "--" needs --server, to say which server it runs');
    }
    return { kind: 'gateway', configPath: values.config, ...listen };
  }
  if (values.config !== undefined && values.server !== undefined) {
    return {
      kind: 'proxy',
      command,
      policy: { configPath: values.config, serverName: values.server },
      ...listen,
    };
  }
  if (command.length === 0) {
    throw new UsageError('missing server command after "--"');
  }
  return { kind: 'proxy', command, ...listen };
}

function parseListen(value: string): ListenAddress {
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d{1,5})$/.exec(value);
  const port = Number(match?.[3]);
  const host = match?.[1] ?? match?.[2];
  if (host === undefined || !Number.isInteger(port) || port > 65535) {
    throw new UsageError(`--listen wants host:port, such as 127.0.0.1:8931, not "${value}"`);
  }
  return { host, port };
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

function parseInitArgs(argv: string[]): CliCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        config: { type: 'string', short: 'c' },
        folder: { type: 'string' },
        trust: { type: 'string', multiple: true },
        write: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help' };
  return {
    kind: 'init',
    configPath: values.config ?? 'moat.yaml',
    folder: values.folder,
    trust: values.trust ?? [],
    write: values.write ?? false,
    packs: positionals,
  };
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
      options: { help: { type: 'boolean', short: 'h' }, key: { type: 'string' } },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (parsed.values.help) return { kind: 'help' };
  if (parsed.positionals.length === 0) throw new UsageError('audit needs a log file or folder');
  const key = parsed.values.key?.toLowerCase();
  if (key !== undefined && !/^[0-9a-f]{32}$/.test(key)) {
    throw new UsageError('--key takes the 32-character fingerprint that mcp-moat audit shows');
  }
  return { kind: 'audit', paths: parsed.positionals, key };
}

function parseLogsArgs(argv: string[]): CliCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        config: { type: 'string', short: 'c' },
        session: { type: 'string' },
        server: { type: 'string', short: 's' },
        decision: { type: 'string' },
        event: { type: 'string' },
        since: { type: 'string' },
        until: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: true,
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) return { kind: 'help' };
  if (values.config === undefined && positionals.length === 0) {
    throw new UsageError('logs needs --config or a log file or folder');
  }
  return {
    kind: 'logs',
    configPath: values.config,
    paths: positionals,
    json: values.json ?? false,
    session: values.session,
    server: values.server,
    decision: values.decision,
    event: values.event,
    since: values.since,
    until: values.until,
  };
}
