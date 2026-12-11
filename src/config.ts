import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export const LABELS = ['untrusted', 'private', 'egress'] as const;
export type Label = (typeof LABELS)[number];

const Labels = z.array(z.enum(LABELS));

const ArgPatterns = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

const ToolRule = z.union([
  z.literal('allow'),
  z.literal('deny'),
  z.strictObject({
    labels: Labels.optional(),
    args: z.record(z.string(), ArgPatterns).optional(),
  }),
]);

// Resources and prompts are switched on or off for a whole server, with labels that count
// towards the session like a tool's.
const ContentRule = z.union([
  z.literal('allow'),
  z.literal('deny'),
  z.strictObject({ labels: Labels }),
]);

const Command = z.union([
  z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.split(/\s+/)),
  z.array(z.string()).min(1),
]);

// Gateway mode exposes tools as "<server>__<tool>". A server name without underscores keeps
// that split unambiguous, and the result stays within the tool-name rules hosts enforce.
const ServerName = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/,
    'server names are 1-32 letters, digits or "-", starting with a letter or digit',
  );

export const PIN_MODES = ['block', 'log', 'off'] as const;
export type PinMode = (typeof PIN_MODES)[number];

const ServerConfig = z.strictObject({
  command: Command.optional(),
  unlisted: z.enum(['allow', 'deny']).default('deny'),
  /** Labels that apply to everything the server offers, on top of per-tool labels. */
  labels: Labels.default([]),
  /**
   * Whether the text the server writes about itself (tool, prompt and resource descriptions,
   * instructions) is trusted. Untrusted text counts towards the session as soon as the client
   * receives it, which is how a poisoned tool description is caught.
   */
  descriptions: z.enum(['trusted', 'untrusted']).default('trusted'),
  tools: z.record(z.string(), ToolRule).default({}),
  resources: ContentRule.default('deny'),
  prompts: ContentRule.default('deny'),
  sampling: z.enum(['allow', 'deny']).default('deny'),
  /** What happens when a tool differs from its pinned definition (ADR 0009). */
  pinning: z.enum(PIN_MODES).default('block'),
});

export const TRIFECTA_MODES = ['block', 'ask', 'log'] as const;
export type TrifectaMode = (typeof TRIFECTA_MODES)[number];

const SessionConfig = z.strictObject({
  /** What happens to an egress call once the session has seen untrusted and private data. */
  trifecta: z.enum(TRIFECTA_MODES).default('block'),
});

// Arguments are written as a digest by default: in full, the audit log would collect every
// secret the agent ever passed to a tool.
const AuditConfig = z.union([
  z.literal('off'),
  z.strictObject({
    /** The folder for the logs, relative to the config; by default `<config name>.audit`. */
    dir: z.string().min(1).optional(),
    arguments: z.enum(['digest', 'full']).default('digest'),
  }),
]);

const Config = z.strictObject({
  session: SessionConfig.prefault({}),
  audit: AuditConfig.default({ arguments: 'digest' }),
  /** The pin file, relative to the config; by default `<config name>.pins.json` beside it. */
  pins: z.string().min(1).optional(),
  servers: z.record(ServerName, ServerConfig),
});

export type ToolRule = z.infer<typeof ToolRule>;
export type ContentRule = z.infer<typeof ContentRule>;
export type ServerConfig = z.infer<typeof ServerConfig>;
export type Config = z.infer<typeof Config>;

export class ConfigError extends Error {}

export function parseConfig(source: string, file = 'config'): Config {
  let raw: unknown;
  try {
    raw = parseYaml(source);
  } catch (error) {
    throw new ConfigError(`${file}: ${(error as Error).message}`);
  }
  const result = Config.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(`${file}: invalid config\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export async function loadConfig(file: string): Promise<Config> {
  let source: string;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    throw new ConfigError(`cannot read ${file}: ${(error as Error).message}`);
  }
  return parseConfig(source, file);
}

/**
 * Picks a server from the config and settles which command runs it. Giving a command both in
 * the file and after "--" is an error rather than a silent override, so it is always clear
 * which binary a policy is attached to.
 */
export function selectServer(
  config: Config,
  name: string,
  commandFromArgs: string[],
): { server: ServerConfig; command: string[] } {
  const server = Object.hasOwn(config.servers, name) ? config.servers[name] : undefined;
  if (server === undefined) {
    const known = Object.keys(config.servers).join(', ') || 'none';
    throw new ConfigError(`no server named "${name}" in the config (servers: ${known})`);
  }
  if (server.command && commandFromArgs.length > 0) {
    throw new ConfigError(`server "${name}" has a command in the config and one after "--"`);
  }
  const command = server.command ?? commandFromArgs;
  if (command.length === 0) {
    throw new ConfigError(`server "${name}" has no command: add one to the config or after "--"`);
  }
  return { server, command };
}

/** Every server with its command, for gateway mode, where the config must name them all. */
export function allServers(
  config: Config,
): { name: string; server: ServerConfig; command: string[] }[] {
  const entries = Object.entries(config.servers);
  if (entries.length === 0) throw new ConfigError('the config lists no servers');
  return entries.map(([name, server]) => {
    if (!server.command) {
      throw new ConfigError(
        `server "${name}" has no command: gateway mode needs one for each server`,
      );
    }
    return { name, server, command: server.command };
  });
}
