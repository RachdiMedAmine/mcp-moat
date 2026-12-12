import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Audit } from './audit.js';
import { canonical } from './canonical.js';
import type { PinMode } from './config.js';

/** What a pin fixes: everything the client is shown of a tool, apart from its name. */
export type ToolDefinition = Record<string, unknown>;

export interface ToolChange {
  tool: string;
  kind: 'new' | 'changed' | 'removed';
  /** For a changed tool, the fields that differ, such as `description` or `inputSchema`. */
  fields: string[];
}

const PinFile = z.strictObject({
  version: z.literal(1),
  servers: z.record(
    z.string(),
    z.strictObject({ tools: z.record(z.string(), z.record(z.string(), z.unknown())) }),
  ),
});
type PinFile = z.infer<typeof PinFile>;

export class PinError extends Error {}

/**
 * `_meta` is left out: it is for clients and servers, not the model, and may carry values that
 * change on every listing.
 */
export function definitionOf(tool: { name: string }): ToolDefinition {
  return Object.fromEntries(
    Object.entries(tool).filter(([key]) => key !== 'name' && key !== '_meta'),
  );
}

export function compare(
  pinned: Record<string, ToolDefinition>,
  current: Record<string, ToolDefinition>,
): ToolChange[] {
  const changes: ToolChange[] = [];
  for (const [tool, definition] of Object.entries(current)) {
    const before = Object.hasOwn(pinned, tool) ? pinned[tool] : undefined;
    if (before === undefined) {
      changes.push({ tool, kind: 'new', fields: [] });
      continue;
    }
    const fields = [...new Set([...Object.keys(before), ...Object.keys(definition)])]
      .filter((field) => canonical(before[field]) !== canonical(definition[field]))
      .sort();
    if (fields.length > 0) changes.push({ tool, kind: 'changed', fields });
  }
  for (const tool of Object.keys(pinned)) {
    if (!Object.hasOwn(current, tool)) changes.push({ tool, kind: 'removed', fields: [] });
  }
  return changes;
}

/** The pinned tool definitions of every server, kept in a JSON file beside the config. */
export class PinStore {
  private readonly changed = new Set<string>();

  private constructor(
    readonly file: string | undefined,
    private readonly data: PinFile,
  ) {}

  static async load(file: string): Promise<PinStore> {
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return new PinStore(file, { version: 1, servers: {} });
      }
      throw new PinError(`cannot read ${file}: ${(error as Error).message}`);
    }
    return new PinStore(file, parsePins(source, file));
  }

  /** A store that is never written, for tests and for runs without a config file. */
  static inMemory(): PinStore {
    return new PinStore(undefined, { version: 1, servers: {} });
  }

  tools(server: string): Record<string, ToolDefinition> | undefined {
    return Object.hasOwn(this.data.servers, server) ? this.data.servers[server]?.tools : undefined;
  }

  set(server: string, tools: Record<string, ToolDefinition>): void {
    this.data.servers[server] = { tools };
    this.changed.add(server);
  }

  /**
   * Writes the servers this process changed. Other processes (one gateway per host) share the
   * file, so it is read again first and only those servers are replaced; the write goes
   * through a temporary file so a reader never sees half of it.
   */
  async save(): Promise<void> {
    if (this.file === undefined || this.changed.size === 0) return;
    let onDisk: PinFile = { version: 1, servers: {} };
    try {
      onDisk = parsePins(await readFile(this.file, 'utf8'), this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    for (const server of this.changed) {
      const pinned = this.data.servers[server];
      if (pinned) onDisk.servers[server] = pinned;
    }
    const sorted = Object.fromEntries(
      Object.entries(onDisk.servers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    // Not the process ID: in containers that share the folder it can be the same.
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ version: 1, servers: sorted }, null, 2)}\n`);
    await rename(temporary, this.file);
    this.changed.clear();
  }
}

function parsePins(source: string, file: string): PinFile {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    throw new PinError(`${file}: ${(error as Error).message}`);
  }
  const result = PinFile.safeParse(raw);
  if (!result.success) {
    throw new PinError(`${file}: invalid pin file\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Where the pins for a config live unless the config names a file: beside it. */
export function pinsFileFor(configPath: string, configured: string | undefined): string {
  const dir = path.dirname(configPath);
  if (configured !== undefined) return path.resolve(dir, configured);
  return path.join(dir, `${path.basename(configPath, path.extname(configPath))}.pins.json`);
}

export function describeChange(server: string, change: ToolChange): string {
  return change.kind === 'new'
    ? `tool "${change.tool}" of "${server}" is new since the server was pinned`
    : `tool "${change.tool}" of "${server}" changed since it was pinned (${change.fields.join(', ')})`;
}

/**
 * Checks the tools a server lists against its pins before the client sees them. A server seen
 * for the first time has all its tools pinned as they are (trust on first use). After that, in
 * `block` mode a changed or new tool is withheld from the list and calls to it are refused
 * until `mcp-moat pin` accepts it; in `log` mode it is reported and passed on.
 */
export class PinGate {
  private readonly withheld = new Map<string, Map<string, ToolChange>>();
  private readonly reported = new Set<string>();
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: PinStore,
    private readonly log: (line: string) => void,
    private readonly audit: Audit,
  ) {}

  filter<T extends { name: string }>(server: string, mode: PinMode, tools: T[]): T[] {
    if (mode === 'off') return tools;
    const current = Object.fromEntries(tools.map((tool) => [tool.name, definitionOf(tool)]));
    const pinned = this.store.tools(server);
    if (pinned === undefined) {
      this.store.set(server, current);
      this.log(`pinned ${String(tools.length)} tool(s) of "${server}" on first use`);
      this.audit.record({ event: 'pinned', server, tools: Object.keys(current) });
      this.persist();
      return tools;
    }

    const changes = compare(pinned, current).filter((change) => change.kind !== 'removed');
    for (const change of changes) {
      // A host may list tools many times; say it once per distinct definition.
      const key = `${server}\0${change.tool}\0${canonical(current[change.tool])}`;
      if (this.reported.has(key)) continue;
      this.reported.add(key);
      const outcome = mode === 'block' ? 'withheld' : 'allowed because the mode is "log"';
      this.log(`pin ${mode}: ${describeChange(server, change)}; ${outcome}`);
      this.audit.record({
        event: 'pin-change',
        server,
        tool: change.tool,
        change: change.kind === 'new' ? 'new' : 'changed',
        fields: change.fields,
        decision: mode === 'block' ? 'withheld' : 'allowed',
      });
    }
    if (mode === 'log') return tools;
    const withheld = new Map(changes.map((change) => [change.tool, change]));
    this.withheld.set(server, withheld);
    return tools.filter((tool) => !withheld.has(tool.name));
  }

  /** Why a call must be refused: its tool was withheld at the server's last listing. */
  refusal(server: string, tool: string): string | undefined {
    const change = this.withheld.get(server)?.get(tool);
    if (change === undefined) return undefined;
    return `${describeChange(server, change)}; run "mcp-moat pin" to review and accept it`;
  }

  /** Resolves once pins taken on first use are on disk. */
  flushed(): Promise<void> {
    return this.saving;
  }

  private persist() {
    // Saves run one after another; a failed save leaves the pins in memory for this session.
    this.saving = this.saving
      .then(() => this.store.save())
      .catch((error: unknown) => {
        this.log(`could not save pins: ${(error as Error).message}`);
      });
  }
}
