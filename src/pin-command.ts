import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { allServers, ConfigError, loadConfig } from './config.js';
import { canonical } from './canonical.js';
import {
  compare,
  definitionOf,
  PinError,
  PinStore,
  pinsFileFor,
  type ToolChange,
  type ToolDefinition,
} from './pins.js';
import { serverTransport } from './stdio.js';

export interface PinCommandOptions {
  configPath: string;
  serverName: string | undefined;
  check: boolean;
  log: (line: string) => void;
  version: string;
}

/**
 * Lists each server's tools, prints how they differ from the pins, and pins them as they are.
 * The full new text is printed, because accepting a change is only as good as reading it.
 */
export async function runPinCommand(options: PinCommandOptions): Promise<number> {
  const { configPath, serverName, check, log } = options;
  let servers;
  let store;
  try {
    const config = await loadConfig(configPath);
    servers = allServers(config);
    if (serverName !== undefined) {
      servers = servers.filter(({ name }) => name === serverName);
      if (servers.length === 0) {
        throw new ConfigError(`no server named "${serverName}" in the config`);
      }
    }
    store = await PinStore.load(pinsFileFor(configPath, config.pins));
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
    log(error.message);
    return 2;
  }

  const lines: string[] = [];
  let differences = 0;
  for (const { name, server, command } of servers) {
    if (server.pinning === 'off') {
      lines.push(`${name}: pinning is off`);
      continue;
    }
    let tools: Tool[];
    try {
      tools = await listTools(command, options.version);
    } catch (error) {
      log(`could not list the tools of "${name}": ${(error as Error).message}`);
      return 1;
    }
    const current = Object.fromEntries(tools.map((tool) => [tool.name, definitionOf(tool)]));
    const changes = compare(store.tools(name) ?? {}, current);
    differences += changes.length;
    lines.push(...report(name, changes, current));
    if (!check && changes.length > 0) store.set(name, current);
  }

  if (!check && differences > 0) {
    await store.save();
    lines.push(`Pinned in ${store.file ?? 'memory'}.`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  return check && differences > 0 ? 1 : 0;
}

async function listTools(command: string[], version: string): Promise<Tool[]> {
  const [executable = '', ...args] = command;
  const client = new Client({ name: 'mcp-moat', version });
  await client.connect(serverTransport(executable, args));
  try {
    const tools: Tool[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor === undefined ? undefined : { cursor });
      tools.push(...page.tools);
      cursor = page.nextCursor;
      // A server that repeats a cursor would otherwise keep this looping.
      if (cursor !== undefined && seen.has(cursor)) break;
      if (cursor !== undefined) seen.add(cursor);
    } while (cursor !== undefined);
    return tools;
  } finally {
    await client.close();
  }
}

function report(
  server: string,
  changes: ToolChange[],
  current: Record<string, ToolDefinition>,
): string[] {
  if (changes.length === 0) {
    return [`${server}: unchanged (${String(Object.keys(current).length)} tools)`];
  }
  const lines = [`${server}: ${String(changes.length)} difference(s)`];
  for (const change of changes) {
    const definition = current[change.tool] ?? {};
    switch (change.kind) {
      case 'removed':
        lines.push(`  removed  ${change.tool}`);
        break;
      case 'new':
        lines.push(`  new      ${change.tool}`);
        lines.push(...fields(definition, Object.keys(definition).sort()));
        break;
      case 'changed':
        lines.push(`  changed  ${change.tool}: ${change.fields.join(', ')}`);
        lines.push(...fields(definition, change.fields));
        break;
    }
  }
  return lines;
}

function fields(definition: ToolDefinition, names: string[]): string[] {
  return names.map((field) =>
    Object.hasOwn(definition, field)
      ? `           ${field}: ${canonical(definition[field])}`
      : `           ${field}: (removed)`,
  );
}
