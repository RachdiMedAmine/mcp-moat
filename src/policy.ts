import { homedir } from 'node:os';
import path from 'node:path';
import picomatch from 'picomatch';
import type { ServerConfig } from './config.js';

export type CallDecision = { allowed: true } | { allowed: false; reason: string };

export interface ServerPolicy {
  /** Whether the tool may appear in tools/list. */
  exposesTool(name: string): boolean;
  checkCall(name: string, args: Record<string, unknown>): CallDecision;
}

type Matcher = (value: string) => boolean;

export function compilePolicy(server: ServerConfig): ServerPolicy {
  const argMatchers = new Map<string, Map<string, Matcher>>();
  for (const [tool, rule] of Object.entries(server.tools)) {
    if (typeof rule === 'object' && rule.args) {
      const matchers = new Map<string, Matcher>();
      for (const [arg, patterns] of Object.entries(rule.args)) {
        matchers.set(arg, compileArgPatterns(Array.isArray(patterns) ? patterns : [patterns]));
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

  return {
    exposesTool,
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
          if (!matches(item)) {
            return {
              allowed: false,
              reason: `argument "${arg}" of "${name}" is outside what the policy allows`,
            };
          }
        }
      }
      return { allowed: true };
    },
  };
}

function compileArgPatterns(patterns: string[]): Matcher {
  const matchers = patterns.map(compileArgPattern);
  return (value) => matchers.some((match) => match(value));
}

function compileArgPattern(pattern: string): Matcher {
  if (isPathPattern(pattern)) {
    const nocase = process.platform === 'win32';
    const match = picomatch(toPosix(path.resolve(expandHome(pattern))), { dot: true, nocase });
    // Resolving the value collapses "..", so "~/projects/../.ssh/id_rsa" is judged as the path
    // the server would actually open, not as the string the model wrote.
    return (value) => match(toPosix(path.resolve(expandHome(value))));
  }
  return picomatch(pattern, { dot: true });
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
