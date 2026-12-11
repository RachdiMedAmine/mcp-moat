import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export const LABELS = ['untrusted', 'private', 'egress'] as const;

const ArgPatterns = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

const ToolRule = z.union([
  z.literal('allow'),
  z.literal('deny'),
  z.strictObject({
    labels: z.array(z.enum(LABELS)).optional(),
    args: z.record(z.string(), ArgPatterns).optional(),
  }),
]);

const Command = z.union([
  z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.split(/\s+/)),
  z.array(z.string()).min(1),
]);

const ServerConfig = z.strictObject({
  command: Command.optional(),
  unlisted: z.enum(['allow', 'deny']).default('deny'),
  tools: z.record(z.string(), ToolRule).default({}),
});

const Config = z.strictObject({
  servers: z.record(z.string(), ServerConfig),
});

export type ToolRule = z.infer<typeof ToolRule>;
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
