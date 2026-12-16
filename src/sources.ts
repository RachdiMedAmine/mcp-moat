import type { Label } from './config.js';
import { compileDestinations, type Declared } from './destinations.js';

/**
 * Where a tool's calls read from, and how to learn that a source is public (ADR 0033). The
 * arguments are named as for destinations, such as `owner/repo`.
 */
export interface SourceRule {
  args?: string[] | undefined;
  /** An argument holding a GitHub search query, whose `repo:` qualifiers are sources too. */
  search?: string | undefined;
  /** `github`: ask GitHub, as a stranger, whether the repository is public. */
  public: 'github';
}

export interface SourceReader {
  /** Every source a call reads from, or undefined when that is not certain. */
  read(args: Record<string, unknown>, declared: Declared): string[] | undefined;
  /** Arguments the rule names that the tool does not declare. */
  unknown(declared: ReadonlySet<string>): string[];
}

export function compileSources(rule: SourceRule): SourceReader {
  const named = rule.args === undefined ? undefined : compileDestinations({ args: rule.args });
  const search = rule.search;
  return {
    unknown: (declared) => [
      ...(named?.unknown(declared) ?? []),
      ...(search === undefined || declared.has(search) ? [] : [search]),
    ],
    read(args, declared) {
      if (declared === undefined || !Object.keys(args).every((name) => declared.has(name))) {
        return undefined;
      }
      const found: string[] = [];
      if (named !== undefined) {
        const { entries, place } = named.read(args, declared);
        if (entries.length > 0) {
          if (place === undefined) return undefined;
          found.push(...(JSON.parse(place) as string[]));
        }
      }
      if (search !== undefined && Object.hasOwn(args, search)) {
        const query = args[search];
        const repositories = typeof query === 'string' ? searchedRepositories(query) : undefined;
        if (repositories === undefined) return undefined;
        found.push(...repositories);
      }
      return found.length === 0 ? undefined : [...new Set(found)].sort();
    },
  };
}

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

/**
 * The repositories a GitHub search query is limited to, by its `repo:` qualifiers, or undefined
 * when the query could reach others: no `repo:`, a qualifier that widens it (`org:`, `user:`),
 * or `OR`, `NOT` or brackets, which could join a wider part. Quoted phrases are only text.
 */
export function searchedRepositories(query: string): string[] | undefined {
  const unquoted = query.replace(/"[^"]*"/g, ' ');
  if (unquoted.includes('"') || /[()]/.test(unquoted) || /\b(?:OR|NOT|AND)\b/.test(unquoted)) {
    return undefined;
  }
  const repositories: string[] = [];
  for (const token of unquoted.split(/\s+/)) {
    const qualifier = /^([a-z-]+):(.*)$/i.exec(token);
    if (qualifier === null) continue;
    const [, name = '', value = ''] = qualifier;
    const key = name.toLowerCase();
    if (key === 'repo') {
      if (!REPOSITORY.test(value)) return undefined;
      repositories.push(value);
    } else if (['org', 'user', 'owner'].includes(key)) {
      return undefined;
    }
  }
  return repositories.length === 0 ? undefined : repositories;
}

export type Visibility = 'public' | 'not public' | 'unknown';

/** What a policy offers about a tool's sources. */
export interface SourcePolicy {
  labelsOf(tool: string): ReadonlySet<Label>;
  sourcesOf(tool: string): SourceReader | undefined;
}

/**
 * The sources a call reads from, when every one is clear and the tool declares every argument
 * it was given; otherwise undefined, and the tool's labels stand.
 */
export function sourcesOf(
  policy: SourcePolicy,
  tool: string,
  args: Record<string, unknown>,
  declared: Declared,
): string[] | undefined {
  return policy.sourcesOf(tool)?.read(args, declared);
}

/**
 * A tool's labels for one call. What anyone can read is not private: when every source is
 * public, `private` is dropped. Nothing else changes, and `untrusted` stays, because anyone
 * can also write there.
 */
export function labelsFor(
  labels: ReadonlySet<Label>,
  sources: string[] | undefined,
  visibility: (source: string) => Visibility,
): ReadonlySet<Label> {
  if (!labels.has('private') || sources === undefined || sources.length === 0) return labels;
  if (!sources.every((source) => visibility(source) === 'public')) return labels;
  return new Set([...labels].filter((label) => label !== 'private'));
}

// A source that could not be checked is asked about again after this long.
const RETRY_UNKNOWN_MS = 60_000;

/**
 * Learns whether sources are public, once each per process, and labels calls with what it
 * knows. A lookup that fails counts as not public, so the tool's own labels stand.
 */
export class SourceLabels {
  private readonly known = new Map<string, { visibility: Promise<Visibility>; at: number }>();

  constructor(
    private readonly lookup: (source: string) => Promise<Visibility> = githubVisibility,
    private readonly now: () => number = Date.now,
  ) {}

  async labels(
    policy: SourcePolicy,
    tool: string,
    args: Record<string, unknown>,
    declared: Declared,
  ): Promise<ReadonlySet<Label>> {
    const labels = policy.labelsOf(tool);
    if (!labels.has('private')) return labels;
    const sources = sourcesOf(policy, tool, args, declared);
    if (sources === undefined) return labels;
    const found = new Map(
      await Promise.all(sources.map(async (source) => [source, await this.of(source)] as const)),
    );
    return labelsFor(labels, sources, (source) => found.get(source) ?? 'unknown');
  }

  private of(source: string): Promise<Visibility> {
    // GitHub's names ignore case.
    const key = source.toLowerCase();
    const cached = this.known.get(key);
    if (cached !== undefined) {
      const stale = this.now() - cached.at > RETRY_UNKNOWN_MS;
      if (!stale) return cached.visibility;
      // Only an unknown answer goes stale; a known one is kept.
      const visibility = cached.visibility.then((v) => (v === 'unknown' ? this.fresh(key) : v));
      this.known.set(key, { visibility, at: this.now() });
      return visibility;
    }
    return this.fresh(key);
  }

  private fresh(key: string): Promise<Visibility> {
    const visibility = this.lookup(key).catch(() => 'unknown' as const);
    this.known.set(key, { visibility, at: this.now() });
    return visibility;
  }
}

/**
 * Asks GitHub without a token, so the answer is what a stranger sees: 200 for a public
 * repository, 404 for one that is private, internal or not there. Anything else is unknown.
 */
export async function githubVisibility(repository: string): Promise<Visibility> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) return 'unknown';
  try {
    const response = await fetch(`https://api.github.com/repos/${repository}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'mcp-moat' },
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 200) return 'public';
    if (response.status === 404) return 'not public';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}
