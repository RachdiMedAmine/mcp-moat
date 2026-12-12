import { readFile } from 'node:fs/promises';
import { logFiles } from './audit-command.js';
import { auditDirFor, readAuditLog, type StoredEntry } from './audit.js';
import { ConfigError, loadConfig } from './config.js';

export interface LogsFilter {
  /** A session ID or the start of one, as the text output shows it. */
  session?: string | undefined;
  server?: string | undefined;
  decision?: string | undefined;
  event?: string | undefined;
  since?: string | undefined;
  until?: string | undefined;
}

export interface LogsOptions extends LogsFilter {
  configPath?: string | undefined;
  paths: string[];
  json: boolean;
}

export class TimeError extends Error {}

/**
 * Shows the entries of audit logs, oldest first across every session, with filters. Each log
 * is verified as it is read; entries from a broken point on are left out, reported on stderr,
 * and make the exit code 1.
 */
export async function runLogsCommand(options: LogsOptions, now = Date.now()): Promise<number> {
  const fail = (message: string) => {
    process.stderr.write(`mcp-moat: ${message}\n`);
    return 2;
  };
  let match: (entry: StoredEntry) => boolean;
  try {
    match = matcher(options, now);
  } catch (error) {
    if (error instanceof TimeError) return fail(error.message);
    throw error;
  }

  const paths = [...options.paths];
  if (options.configPath !== undefined) {
    try {
      const config = await loadConfig(options.configPath);
      paths.push(
        auditDirFor(options.configPath, config.audit === 'off' ? undefined : config.audit.dir),
      );
    } catch (error) {
      if (error instanceof ConfigError) return fail(error.message);
      throw error;
    }
  }
  const files = await logFiles(paths);
  if (files === undefined) return 2;

  let broken = 0;
  const entries: StoredEntry[] = [];
  for (const file of files) {
    const { entries: read, verification } = readAuditLog(await readFile(file, 'utf8'));
    if (!verification.intact) {
      broken += 1;
      process.stderr.write(
        `mcp-moat: ${file}: BROKEN at line ${String(verification.line)}: ${verification.problem}; ` +
          'entries from there on are not shown\n',
      );
    }
    entries.push(...read.filter(match));
  }
  // Sessions served over HTTP run side by side, so their logs interleave in time.
  entries.sort(
    (a, b) =>
      text(a.time).localeCompare(text(b.time)) ||
      text(a.session).localeCompare(text(b.session)) ||
      Number(a.seq) - Number(b.seq),
  );

  if (options.json) {
    process.stdout.write(entries.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
  } else if (entries.length === 0) {
    process.stderr.write('mcp-moat: no entries match\n');
  } else {
    process.stdout.write(entries.map((entry) => `${formatEntry(entry)}\n`).join(''));
  }
  return broken > 0 ? 1 : 0;
}

function matcher(filter: LogsFilter, now: number): (entry: StoredEntry) => boolean {
  const since = filter.since === undefined ? undefined : parseTime(filter.since, now);
  const until = filter.until === undefined ? undefined : parseTime(filter.until, now);
  return (entry) => {
    if (filter.session !== undefined && !text(entry.session).startsWith(filter.session)) {
      return false;
    }
    if (filter.server !== undefined && !involves(entry, filter.server)) return false;
    if (filter.decision !== undefined && entry.decision !== filter.decision) return false;
    if (filter.event !== undefined && entry.event !== filter.event) return false;
    const time = Date.parse(text(entry.time));
    if (since !== undefined && !(time >= since)) return false;
    if (until !== undefined && !(time <= until)) return false;
    return true;
  };
}

/** A session's start names every server it runs, so it belongs to each of them. */
function involves(entry: StoredEntry, server: string): boolean {
  return (
    entry.server === server || (Array.isArray(entry.servers) && entry.servers.includes(server))
  );
}

/**
 * An ISO 8601 date or time (a date alone is midnight UTC), or a span back from now such as
 * 30m, 12h or 7d.
 */
export function parseTime(value: string, now: number): number {
  const span = /^(\d+)([smhd])$/.exec(value);
  if (span) {
    const unit = { s: 1, m: 60, h: 3600, d: 86400 }[span[2] as 's' | 'm' | 'h' | 'd'];
    return now - Number(span[1]) * unit * 1000;
  }
  const time = /^\d{4}-\d{2}-\d{2}/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) {
    throw new TimeError(`"${value}" is not a time: use 2026-12-12, 2026-12-12T09:30Z or 2h`);
  }
  return time;
}

/** One line per entry: time, session, what happened, server, operation, reason. */
export function formatEntry(entry: StoredEntry): string {
  const time = text(entry.time).replace(/\.\d+Z$/, 'Z');
  const session = text(entry.session).slice(0, 8);
  const [what, details] = describe(entry);
  return clean(`${time}  ${session}  ${what.padEnd(9)}  ${details}`.trimEnd());
}

function describe(entry: StoredEntry): [string, string] {
  const server = text(entry.server);
  const operation = text(entry.operation);
  const reason = entry.reason === undefined ? '' : `: ${text(entry.reason)}`;
  switch (entry.event) {
    case 'start':
      return [
        'start',
        `${text(entry.mode)} of ${list(entry.servers)}, trifecta ${text(entry.trifecta)}, ` +
          `mcp-moat ${text(entry.version)}`,
      ];
    case 'end':
      return ['end', ''];
    case 'call': {
      const by = entry.by === undefined ? '' : ` by ${text(entry.by)}`;
      return [text(entry.decision), `${server}  ${operation}${by}${reason}`];
    }
    case 'answer':
      return [text(entry.decision), `${server}  ${operation}${reason}`];
    case 'observed':
      return ['untrusted', `${server}  ${operation}: descriptions counted as untrusted`];
    case 'redacted':
      return [
        text(entry.decision),
        `${server}  ${operation}: ` +
          (isRecord(entry.kinds)
            ? Object.entries(entry.kinds)
                .map(([kind, count]) => `${text(count)} ${kind}`)
                .join(', ')
            : text(entry.kinds)),
      ];
    case 'pinned':
      return ['pinned', `${server}  ${list(entry.tools)}`];
    case 'pin-change':
      return [
        text(entry.decision),
        `${server}  ${text(entry.tool)}: ${text(entry.change)} (${list(entry.fields)})`,
      ];
    default:
      return [text(entry.event), JSON.stringify(entry)];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function list(value: unknown): string {
  return Array.isArray(value) ? value.map(text).join(', ') : text(value);
}

/**
 * Tool names, URIs and reasons can come from the model or a server. Escaping control
 * characters keeps them from forging lines or sending escape sequences to the terminal.
 */
function clean(line: string): string {
  return line.replace(
    // eslint-disable-next-line no-control-regex -- matching control characters is the point
    /[\u0000-\u001f\u007f-\u009f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
