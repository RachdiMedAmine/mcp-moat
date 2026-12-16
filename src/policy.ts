import { homedir } from 'node:os';
import path from 'node:path';
import picomatch from 'picomatch';
import type { ContentRule, Label, PinMode, ServerConfig } from './config.js';
import { compileDestinations, type DestinationReader } from './destinations.js';
import { protectedPlace, soundsLikeWrite } from './protected.js';
import { realPath } from './real-path.js';
import { compileSources, type SourceReader } from './sources.js';

export type CallDecision = { allowed: true } | { allowed: false; reason: string };

export type ContentKind = 'resources' | 'prompts';

export interface ServerPolicy {
  /** Whether the tool may appear in tools/list. */
  exposesTool(name: string): boolean;
  checkCall(name: string, args: Record<string, unknown>): CallDecision;
  /** The tool's own labels plus the server's. */
  labelsOf(tool: string): ReadonlySet<Label>;
  /** How to read where the tool's calls send data, if the config says. */
  destinationsOf(tool: string): DestinationReader | undefined;
  /** How to read where the tool's calls read from, if the config says (ADR 0033). */
  sourcesOf(tool: string): SourceReader | undefined;
  /** Whether resources or prompts are offered at all, and the labels a read counts as. */
  content(kind: ContentKind): { exposed: boolean; labels: ReadonlySet<Label> };
  allowsSampling: boolean;
  /** Whether what the server says about its tools, prompts and resources is untrusted text. */
  untrustedDescriptions: boolean;
  pinning: PinMode;
  /** Whether secrets are checked in what the server returns and in egress calls to it. */
  checksSecrets: boolean;
}

/** Why a value fails an argument rule, or `undefined` when it passes. */
type Matcher = (value: string) => string | undefined;

const OUTSIDE = 'is outside what the policy allows';

export function compilePolicy(server: ServerConfig): ServerPolicy {
  const argMatchers = new Map<string, Map<string, Matcher>>();
  const destinations = new Map<string, DestinationReader>();
  const sources = new Map<string, SourceReader>();
  for (const [tool, rule] of Object.entries(server.tools)) {
    if (typeof rule === 'object' && rule.to) destinations.set(tool, compileDestinations(rule.to));
    if (typeof rule === 'object' && rule.from) {
      sources.set(tool, compileSources(rule.from));
    }
    if (typeof rule === 'object' && rule.args) {
      const writes = rule.writes ?? soundsLikeWrite(tool);
      const matchers = new Map<string, Matcher>();
      for (const [arg, patterns] of Object.entries(rule.args)) {
        const list = Array.isArray(patterns) ? patterns : [patterns];
        matchers.set(arg, compileArgPatterns(list, writes));
      }
      argMatchers.set(tool, matchers);
    }
  }

  const exposesTool = (name: string) => {
    // Object.hasOwn: a tool named "constructor" or "__proto__" must not hit Object.prototype.
    const rule = Object.hasOwn(server.tools, name) ? server.tools[name] : undefined;
    if (rule === undefined) return server.unlisted === 'allow';
    return rule !== 'deny';
  };

  const toolLabels = (tool: string): Label[] => {
    const rule = Object.hasOwn(server.tools, tool) ? server.tools[tool] : undefined;
    return typeof rule === 'object' ? (rule.labels ?? []) : [];
  };
  const contentOf = (rule: ContentRule) => ({
    exposed: rule !== 'deny',
    labels: new Set([...server.labels, ...(typeof rule === 'object' ? rule.labels : [])]),
  });
  const content = { resources: contentOf(server.resources), prompts: contentOf(server.prompts) };

  return {
    exposesTool,
    labelsOf: (tool) => new Set([...server.labels, ...toolLabels(tool)]),
    destinationsOf: (tool) => destinations.get(tool),
    sourcesOf: (tool) => sources.get(tool),
    content: (kind) => content[kind],
    allowsSampling: server.sampling === 'allow',
    untrustedDescriptions: server.descriptions === 'untrusted',
    pinning: server.pinning,
    checksSecrets: server.redaction === 'on',
    checkCall(name, args) {
      if (!exposesTool(name)) {
        return { allowed: false, reason: `tool "${name}" is not allowed by policy` };
      }
      for (const [arg, matches] of argMatchers.get(name) ?? []) {
        // A rule on an argument that is absent or not a string fails closed: the server would
        // pick a default or interpret the value in a way the rule never checked.
        const value = Object.hasOwn(args, arg) ? args[arg] : undefined;
        const values = Array.isArray(value) ? (value as unknown[]) : [value];
        for (const item of values) {
          if (typeof item !== 'string') {
            return {
              allowed: false,
              reason: `argument "${arg}" of "${name}" must be a string to be checked`,
            };
          }
          const problem = matches(item);
          if (problem !== undefined) {
            return { allowed: false, reason: `argument "${arg}" of "${name}" ${problem}` };
          }
        }
      }
      return { allowed: true };
    },
  };
}

function compileArgPatterns(patterns: string[], writes: boolean): Matcher {
  const matchers = patterns.map((pattern) => compileArgPattern(pattern, writes));
  return (value) => {
    let problem = OUTSIDE;
    for (const match of matchers) {
      const result = match(value);
      if (result === undefined) return undefined;
      // A pattern that covers the path but not its protected place says more than "outside".
      if (result !== OUTSIDE) problem = result;
    }
    return problem;
  };
}

function compileArgPattern(pattern: string, writes: boolean): Matcher {
  if (isPathPattern(pattern)) {
    const nocase = process.platform === 'win32';
    const written = toPosix(path.resolve(expandHome(pattern)));
    const matchWritten = picomatch(written, { dot: true, nocase });
    const { base, glob } = picomatch.scan(written);
    const matchers = new Map<string, (value: string) => boolean>();
    const matcherFor = (realPattern: string) => {
      let match = matchers.get(realPattern);
      if (!match) {
        match = picomatch(realPattern, { dot: true, nocase });
        matchers.set(realPattern, match);
      }
      return match;
    };
    return (value) => {
      // Resolving the value collapses "..", so "~/projects/../.ssh/id_rsa" is judged as the
      // path the server would open if it cleans paths up itself.
      const target = toPosix(path.resolve(expandHome(value)));
      if (!matchWritten(target)) return OUTSIDE;
      // The value and the folder the pattern names are also judged where they really are, with
      // links followed and ".." applied as the system applies it, for servers that pass the
      // path on as they got it (ADR 0027). Both are looked up at each call, since a link can
      // appear or change between calls.
      let realTarget: string;
      let realPattern: string;
      try {
        realTarget = toPosix(realPath(absolute(expandHome(value))));
        // "C:" alone names the current folder on that drive, not its root.
        const folder = /^[A-Za-z]:$/.test(base) ? `${base}/` : base;
        const realBase = toPosix(realPath(path.resolve(folder)));
        realPattern = glob === '' ? realBase : `${realBase.replace(/\/$/, '')}/${glob}`;
      } catch (error) {
        return `cannot be followed to a real path (${(error as Error).message})`;
      }
      if (!matcherFor(realPattern)(realTarget)) return OUTSIDE;
      if (!writes) return undefined;
      // Both spellings count: a link named ".vscode" is still where an editor looks.
      const place = protectedPlace(target, written) ?? protectedPlace(realTarget, realPattern);
      return place === undefined
        ? undefined
        : `writes to ${place}, where a file can run code or change an agent's settings; ` +
            `a pattern has to name ${place} to allow it`;
    };
  }
  const match = picomatch(pattern, { dot: true });
  return (value) => (match(value) ? undefined : OUTSIDE);
}

/** An absolute path without collapsing "..", which only the file system can apply correctly. */
function absolute(p: string): string {
  return path.isAbsolute(p) ? p : `${process.cwd()}${path.sep}${p}`;
}

function isPathPattern(pattern: string): boolean {
  return pattern.startsWith('~/') || pattern.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(pattern);
}

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? homedir() + p.slice(1) : p;
}

function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}
