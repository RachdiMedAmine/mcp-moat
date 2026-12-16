import picomatch from 'picomatch';
import { isRecord } from './refusals.js';

/** Where a tool's calls send data, from the `to` key of its rule (ADR 0018). */
export interface DestinationRule {
  args: string[];
  trusted?: string[] | undefined;
  none?: 'allow' | undefined;
}

/** One value found in an argument named by the rule. */
export interface DestinationEntry {
  arg: string;
  value: unknown;
  /** False when the value is not where, or what, the rule says. It is never trusted then. */
  clear: boolean;
}

/** Where one call would send data. */
export interface Destination {
  entries: DestinationEntry[];
  /** Why no outsider can receive the call's data; absent when one might. */
  safe?: 'trusted' | 'none';
  /**
   * Where the call goes, as one string, when every destination it names was read clearly:
   * the same place gives the same string. Absent when that is not certain.
   */
  place?: string;
}

/**
 * The top-level arguments a tool declares in its input schema, or undefined when the client
 * has not listed the tool in this session.
 */
export type Declared = ReadonlySet<string> | undefined;

export interface DestinationReader {
  read(args: Record<string, unknown>, declared: Declared): Destination;
  /** Arguments the rule names that the tool does not declare. */
  unknown(declared: ReadonlySet<string>): string[];
}

const NAME = String.raw`[\w$-]+`;
const JOINED = new RegExp(`^${NAME}(/${NAME})+$`);
const NESTED = new RegExp(String.raw`^${NAME}(\[\])?(\.${NAME}(\[\])?)*$`);

/** Why an entry of `args` cannot be used, or undefined if it can. */
export function argumentProblem(path: string): string | undefined {
  return JOINED.test(path) || NESTED.test(path)
    ? undefined
    : 'expected an argument name, names joined by "/", or a path such as "attendees[].email"';
}

export function compileDestinations(rule: DestinationRule): DestinationReader {
  const trusts = (rule.trusted ?? []).map(compilePattern);
  const roots = rule.args.flatMap((path) =>
    JOINED.test(path) ? path.split('/') : [path.replace(/[[.].*$/, '')],
  );
  const choices = alternatives(rule.args);
  const single = rule.args.filter((arg) => !choices.has(arg.slice(0, arg.lastIndexOf('.'))));
  return {
    unknown: (declared) => [...new Set(roots)].filter((root) => !declared.has(root)),
    read(args, declared) {
      const entries = [
        ...single.flatMap((arg) => valuesAt(args, arg).map((found) => ({ arg, ...found }))),
        ...[...choices].flatMap(([object, fields]) => chosen(args, object, fields)),
      ];
      // An argument missing from the schema could be another destination, or show that the
      // rule names the wrong ones. Neither can be judged.
      const understood =
        declared !== undefined &&
        roots.every((root) => declared.has(root)) &&
        Object.keys(args).every((name) => declared.has(name));
      if (!understood) return { entries };
      if (entries.length === 0)
        return rule.none === 'allow' ? { entries, safe: 'none' } : { entries };
      const values = entries.flatMap(({ value, clear }) =>
        clear && typeof value === 'string' ? [value] : [],
      );
      if (values.length < entries.length) return { entries };
      const place = JSON.stringify([...new Set(values)].sort());
      const trusted = values.every((value) => trusts.some((matches) => matches(value)));
      return trusted ? { entries, safe: 'trusted', place } : { entries, place };
    },
  };
}

type Found = Omit<DestinationEntry, 'arg'>;

/**
 * Paths such as `parent.page_id` and `parent.database_id`, which name fields of one object
 * without lists on the way: the object holds one of them, so a missing one is not unclear.
 * Grouped by the object's path, where two or more fields are named.
 */
function alternatives(paths: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    if (JOINED.test(path) || path.includes('[]') || !path.includes('.')) continue;
    const at = path.lastIndexOf('.');
    const object = path.slice(0, at);
    groups.set(object, [...(groups.get(object) ?? []), path.slice(at + 1)]);
  }
  return new Map([...groups].filter(([, fields]) => fields.length > 1));
}

/**
 * The destinations an object of alternatives holds. It may hold only the named fields, and a
 * `type` that names the one present, as in `{ type: 'page_id', page_id: '…' }`. Anything else
 * could be a destination the rule does not know, so the object is then unclear.
 */
function chosen(
  args: Record<string, unknown>,
  object: string,
  fields: string[],
): DestinationEntry[] {
  let value: unknown = args;
  for (const name of object.split('.')) {
    if (isAbsent(value)) return [];
    if (!isRecord(value)) return [{ arg: object, value, clear: false }];
    value = own(value, name);
  }
  if (isAbsent(value)) return [];
  if (!isRecord(value)) return [{ arg: object, value, clear: false }];
  const record = value;
  const present = fields.filter((field) => !isAbsent(own(record, field)));
  const named = (key: string) =>
    fields.includes(key) || (key === 'type' && present.some((field) => record[key] === field));
  if (present.length === 0 || !Object.keys(record).every(named)) {
    return [{ arg: object, value: record, clear: false }];
  }
  return present.map((field) => ({ arg: `${object}.${field}`, value: record[field], clear: true }));
}

const isAbsent = (value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);

function valuesAt(args: Record<string, unknown>, path: string): Found[] {
  if (JOINED.test(path)) return joined(path.split('/').map((name) => [name, own(args, name)]));
  const [first = '', ...rest] = path.replaceAll('[]', '').split('.');
  return follow(own(args, first), rest);
}

/** `owner/repo`: several arguments that name one destination together. */
function joined(parts: [string, unknown][]): Found[] {
  if (parts.every(([, value]) => isAbsent(value))) return [];
  const clear = parts.every(
    ([, value]) =>
      typeof value === 'string' && !['', '.', '..'].includes(value) && !value.includes('/'),
  );
  return clear
    ? [{ value: parts.map(([, value]) => value).join('/'), clear }]
    : [{ value: Object.fromEntries(parts), clear }];
}

/** Follows field names into a value, taking every item of a list on the way. */
function follow(value: unknown, fields: string[]): Found[] {
  if (isAbsent(value)) return [];
  if (Array.isArray(value)) return value.flatMap((item) => follow(item, fields));
  const [field, ...rest] = fields;
  if (field === undefined) return [{ value, clear: true }];
  const inner = isRecord(value) ? own(value, field) : undefined;
  return isAbsent(inner) ? [{ value, clear: false }] : follow(inner, rest);
}

// Object.hasOwn: an argument named "constructor" must not read Object.prototype.
const own = (value: Record<string, unknown>, name: string) =>
  Object.hasOwn(value, name) ? value[name] : undefined;

type Matcher = (value: string) => boolean;

const URL_PATTERN = /^(https?):\/\/(\*\.)?([^/*?#@\\]+)(\/[^?#]*)?$/i;

/** Why a `trusted` pattern cannot be used, or undefined if it can. */
export function patternProblem(pattern: string): string | undefined {
  if (pattern.startsWith('!')) return 'a pattern that starts with "!" would trust everything else';
  if (!pattern.includes('://')) return undefined;
  const host = URL_PATTERN.exec(pattern)?.[3];
  return host !== undefined && URL.canParse(`https://${host}`)
    ? undefined
    : 'expected http(s)://host or http(s)://*.host, then an optional path';
}

function compilePattern(pattern: string): Matcher {
  return pattern.includes('://') ? compileUrlPattern(pattern) : compileNamePattern(pattern);
}

// What separates, quotes or comments in an address, a list or a URL: a server may read two
// destinations, or another one, where the pattern saw a single trusted one.
const UNCLEAR = /[\s\p{C}\p{Default_Ignorable_Code_Point},;"'`<>()\\?%]|:\/\/|.#/u;

function compileNamePattern(pattern: string): Matcher {
  const matches = picomatch(pattern, { dot: true });
  return (value) => !UNCLEAR.test(value) && value.split('@').length <= 2 && matches(value);
}

/** Compares the parsed URL, so that nothing before or after the host can pass for it. */
function compileUrlPattern(pattern: string): Matcher {
  const [, scheme = '', subdomains, host = '', path] = URL_PATTERN.exec(pattern) ?? [];
  const wanted = new URL(`${scheme}://${host}`);
  const matchesPath = path === undefined ? () => true : picomatch(path, { dot: true });
  return (value) => {
    // Written out in full, with no user name: parsers disagree about anything else.
    if (!/^https?:\/\/[^/?#@\\]+([/?#]|$)/i.test(value)) return false;
    // A second URL inside the first may be read as a list, or be where a redirect leads.
    if (/[\s\p{C}\\]|:\/\/.*:\/\//u.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    const sameHost =
      subdomains === undefined
        ? url.hostname === wanted.hostname
        : url.hostname.endsWith(`.${wanted.hostname}`);
    return (
      url.protocol === wanted.protocol &&
      url.port === wanted.port &&
      sameHost &&
      // An encoded slash or dot may lead a server to another path than the one compared.
      (path === undefined || !/%(2e|2f|5c)/i.test(url.pathname)) &&
      matchesPath(url.pathname)
    );
  };
}

/** The part of a server's policy that says where its tools send data. */
interface DestinationPolicy {
  destinationsOf(tool: string): DestinationReader | undefined;
  sourcesOf?(tool: string): { unknown(declared: ReadonlySet<string>): string[] } | undefined;
}

/**
 * Applies destination rules in one session. A rule is only as good as the tool's schema it was
 * written for, so it needs the arguments the tool declared when the client listed it.
 */
export class DeclaredArguments {
  private readonly tools = new Map<string, ReadonlySet<string>>();
  private readonly reported = new Set<string>();

  constructor(private readonly log: (line: string) => void) {}

  /** Takes a tool as the client is about to see it. */
  note(server: string, tool: { name: string }, policy: DestinationPolicy): void {
    const readers = [
      ['to', policy.destinationsOf(tool.name), 'count as sending data out'],
      ['from', policy.sourcesOf?.(tool.name), 'keep all their labels'],
    ] as const;
    if (readers.every(([, reader]) => reader === undefined)) return;
    const schema = 'inputSchema' in tool ? tool.inputSchema : undefined;
    const properties = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
    const declared = new Set(Object.keys(properties));
    this.tools.set(key(server, tool.name), declared);

    for (const [rule, reader, effect] of readers) {
      const unknown = reader?.unknown(declared).join(', ') ?? '';
      const line =
        `"${rule}" of tool "${tool.name}" of "${server}" names arguments the tool does not have ` +
        `(${unknown}), so its calls ${effect}`;
      // A client may list tools many times.
      if (unknown === '' || this.reported.has(line)) continue;
      this.reported.add(line);
      this.log(line);
    }
  }

  /** The arguments a tool declared when the client listed it, if it has a rule that needs them. */
  declaredOf(server: string, tool: string): ReadonlySet<string> | undefined {
    return this.tools.get(key(server, tool));
  }

  destination(
    server: string,
    tool: string,
    args: Record<string, unknown>,
    policy: DestinationPolicy,
  ): Destination | undefined {
    return policy.destinationsOf(tool)?.read(args, this.tools.get(key(server, tool)));
  }
}

const key = (server: string, tool: string) => `${server}/${tool}`;
