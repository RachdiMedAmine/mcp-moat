import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import {
  argumentProblem,
  patternProblem as trustedProblem,
  type DestinationRule,
} from './destinations.js';
import { BUILT_IN_KINDS, patternProblem } from './secrets.js';
import type { SourceRule } from './sources.js';

export const LABELS = ['untrusted', 'private', 'egress'] as const;
export type Label = (typeof LABELS)[number];

const Labels = z.array(z.enum(LABELS));

const ArgPatterns = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

/** A string checked by a function that says what is wrong with it. */
const checked = (problem: (value: string) => string | undefined) =>
  z.string().superRefine((value, ctx) => {
    const message = problem(value);
    if (message !== undefined) ctx.addIssue({ code: 'custom', message });
  });

// Where a tool's calls send data (ADR 0018).
const Destinations: z.ZodType<DestinationRule> = z.strictObject({
  /** Arguments that hold destinations. */
  args: z.array(checked(argumentProblem)).min(1),
  /** Destinations that no outsider can read, so that sending there is not egress. */
  trusted: z.array(checked(trustedProblem)).optional(),
  /** What a call without a destination is: `allow` when it then stays with the user. */
  none: z.literal('allow').optional(),
});

// Where a tool's calls read from, so that reading a public source is not private (ADR 0033).
const Sources: z.ZodType<SourceRule> = z
  .strictObject({
    /** Arguments that name the source, as for destinations. */
    args: z.array(checked(argumentProblem)).min(1).optional(),
    /** An argument holding a GitHub search query; its `repo:` qualifiers are sources. */
    search: z
      .string()
      .regex(/^[\w$-]+$/, 'expected an argument name')
      .optional(),
    /** How to learn that a source is public: `github` asks GitHub, as a stranger would. */
    public: z.literal('github'),
  })
  .refine((rule) => rule.args !== undefined || rule.search !== undefined, {
    error: '"from" needs args, search or both',
  });

const ToolRule = z.union([
  z.literal('allow'),
  z.literal('deny'),
  z.strictObject({
    labels: Labels.optional(),
    args: z.record(z.string(), ArgPatterns).optional(),
    to: Destinations.optional(),
    from: Sources.optional(),
    /** Whether the tool writes, which keeps its path rules out of protected places (ADR 0026). */
    writes: z.boolean().optional(),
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

const ServerConfig = z
  .strictObject({
    command: Command.optional(),
    /** A remote server, reached over Streamable HTTP, instead of a command. */
    url: z.url({ protocol: /^https?$/ }).optional(),
    /** Headers sent to a remote server; `${NAME}` is replaced by that environment variable. */
    headers: z.record(z.string(), z.string()).default({}),
    /**
     * Environment variables meant for this server, such as its token. They must be set, and no
     * other server in the config receives them.
     */
    env: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'not a variable name')).default([]),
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
    /**
     * `off` exempts the server from secret checks, for one whose job is to hand out secrets the
     * agent is meant to use (ADR 0014).
     */
    redaction: z.enum(['on', 'off']).default('on'),
  })
  .superRefine(({ labels, tools }, ctx) => {
    for (const [name, rule] of Object.entries(tools)) {
      if (typeof rule !== 'object' || rule.to === undefined) continue;
      if (labels.includes('egress') || rule.labels?.includes('egress')) continue;
      // Without the label the rule would do nothing, which its author cannot have meant.
      ctx.addIssue({
        code: 'custom',
        path: ['tools', name, 'to'],
        message: '"to" needs the "egress" label on the tool or its server',
      });
    }
  });

export const TRIFECTA_MODES = ['block', 'ask', 'log'] as const;
export type TrifectaMode = (typeof TRIFECTA_MODES)[number];

const SessionConfig = z.strictObject({
  /** What happens to an egress call once the session has seen untrusted and private data. */
  trifecta: z.enum(TRIFECTA_MODES).default('block'),
});

export const RESULT_MODES = ['redact', 'log', 'off'] as const;
export type ResultMode = (typeof RESULT_MODES)[number];
export const ARGUMENT_MODES = ['block', 'ask', 'log', 'off'] as const;
export type ArgumentMode = (typeof ARGUMENT_MODES)[number];

const RedactionConfig = z.strictObject({
  /** Secrets in what servers send back: tool results, resources, prompts, log messages. */
  results: z.enum(RESULT_MODES).default('redact'),
  /** Secrets in the arguments of an egress call, on their way out. */
  arguments: z.enum(ARGUMENT_MODES).default('block'),
  disable: z.array(z.enum(BUILT_IN_KINDS)).default([]),
  /** Extra secret formats, by name, as regular expressions. */
  patterns: z
    .record(z.string(), z.string().min(1))
    .default({})
    // Checked here rather than on the key, where zod would only say "invalid key".
    .superRefine((patterns, ctx) => {
      for (const [name, source] of Object.entries(patterns)) {
        if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'pattern names are lowercase letters, digits and "-"',
          });
        }
        if ((BUILT_IN_KINDS as readonly string[]).includes(name)) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'this name is taken by a built-in pattern',
          });
        }
        const problem = patternProblem(source);
        if (problem !== undefined) {
          ctx.addIssue({ code: 'custom', path: [name], message: `unusable pattern: ${problem}` });
        }
      }
    }),
});

// Arguments are written as a digest by default: in full, the audit log would collect every
// secret the agent ever passed to a tool.
const AuditConfig = z.union([
  z.literal('off'),
  z.strictObject({
    /** The folder for the logs, relative to the config; by default `<config name>.audit`. */
    dir: z.string().min(1).optional(),
    arguments: z.enum(['digest', 'full']).default('digest'),
    /**
     * The key that signs the logs, relative to the config; by default `<config name>.key` beside
     * it, created on first use. `off` writes unsigned logs (ADR 0028).
     */
    key: z.union([z.literal('off'), z.string().min(1)]).optional(),
  }),
]);

const Config = z.strictObject({
  session: SessionConfig.prefault({}),
  redaction: RedactionConfig.prefault({}),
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

/** Where a server is: a command to start, or a remote URL with the headers to send it. */
export type Target =
  | {
      kind: 'stdio';
      command: string[];
      /** Variables that belong to other servers, left out of this one's environment. */
      withheld?: string[];
    }
  | { kind: 'http'; url: URL; headers: Record<string, string> };

/**
 * Picks a server from the config and settles where it is. Giving a command both in the file
 * and after "--" is an error rather than a silent override, so it is always clear which
 * binary a policy is attached to.
 */
export function selectServer(
  config: Config,
  name: string,
  commandFromArgs: string[],
  env: NodeJS.ProcessEnv = process.env,
): { server: ServerConfig; target: Target } {
  const server = Object.hasOwn(config.servers, name) ? config.servers[name] : undefined;
  if (server === undefined) {
    const known = Object.keys(config.servers).join(', ') || 'none';
    throw new ConfigError(`no server named "${name}" in the config (servers: ${known})`);
  }
  if ((server.command ?? server.url) !== undefined && commandFromArgs.length > 0) {
    throw new ConfigError(`server "${name}" has a command or URL in the config and one after "--"`);
  }
  if (server.command === undefined && server.url === undefined && commandFromArgs.length > 0) {
    return { server, target: commandTarget(config, name, server, commandFromArgs, env) };
  }
  return { server, target: targetOf(config, name, server, env) };
}

/** Every server with where it is, for gateway mode, where the config must name them all. */
export function allServers(
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
): { name: string; server: ServerConfig; target: Target }[] {
  const entries = Object.entries(config.servers);
  if (entries.length === 0) throw new ConfigError('the config lists no servers');
  return entries.map(([name, server]) => ({
    name,
    server,
    target: targetOf(config, name, server, env),
  }));
}

function commandTarget(
  config: Config,
  name: string,
  server: ServerConfig,
  command: string[],
  env: NodeJS.ProcessEnv,
): Target {
  const unset = server.env.filter((variable) => !env[variable]);
  if (unset.length > 0) {
    throw new ConfigError(`server "${name}" needs ${unset.join(', ')} in the environment`);
  }
  const withheld = Object.values(config.servers)
    .flatMap((other) => [...other.env, ...Object.values(other.headers).flatMap(variablesIn)])
    .filter((variable) => !server.env.includes(variable));
  return {
    kind: 'stdio',
    command,
    ...(withheld.length > 0 && { withheld: [...new Set(withheld)] }),
  };
}

function targetOf(
  config: Config,
  name: string,
  server: ServerConfig,
  env: NodeJS.ProcessEnv,
): Target {
  if (server.command !== undefined && server.url !== undefined) {
    throw new ConfigError(`server "${name}" has both a command and a URL`);
  }
  if (server.command !== undefined) {
    if (Object.keys(server.headers).length > 0) {
      throw new ConfigError(`server "${name}" has headers but no URL to send them to`);
    }
    return commandTarget(config, name, server, server.command, env);
  }
  if (server.url === undefined) {
    throw new ConfigError(`server "${name}" has no command or URL`);
  }
  if (server.env.length > 0) {
    throw new ConfigError(`server "${name}" is remote and has no environment; use headers`);
  }
  const url = new URL(server.url);
  // Headers usually carry a token; over plain HTTP anyone on the path could read it.
  if (url.protocol !== 'https:' && !isLoopback(url.hostname)) {
    throw new ConfigError(`server "${name}": a remote URL must use https`);
  }
  const headers = Object.fromEntries(
    Object.entries(server.headers).map(([header, value]) => [
      header,
      expandVariables(
        value,
        (variable) => {
          throw new ConfigError(
            `server "${name}": header "${header}" uses \${${variable}}, which is not set`,
          );
        },
        env,
      ),
    ]),
  );
  return { kind: 'http', url, headers };
}

const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

const variablesIn = (value: string) =>
  [...value.matchAll(VARIABLE)].flatMap(([, variable]) => variable ?? []);

function expandVariables(
  value: string,
  missing: (variable: string) => never,
  env: NodeJS.ProcessEnv,
): string {
  return value.replace(VARIABLE, (_, variable: string) => {
    const found = env[variable];
    return found === undefined || found === '' ? missing(variable) : found;
  });
}

/** Whether a host name means this machine, the only place plain HTTP is accepted. */
export function isLoopback(hostname: string): boolean {
  const host = hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host);
}
