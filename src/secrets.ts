/**
 * Secret formats mcp-moat recognises without configuration. Each is chosen for a distinctive
 * shape (a fixed prefix, a key header, a labelled assignment) so that ordinary text rarely
 * matches. Generic high-entropy strings are deliberately not detected: see ADR 0014.
 *
 * Order matters: a string is rewritten kind by kind, and `anthropic-key` has to come before
 * `openai-key`, whose prefix it shares.
 */
const BUILT_IN = {
  'private-key':
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  'aws-access-key': /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
  // AWS secret keys have no prefix; only the conventional name next to one makes it certain.
  'aws-secret-key':
    /(?<=aws_?secret_?access_?key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/gi,
  'github-token': /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g,
  'gitlab-token': /\bglpat-[A-Za-z0-9_-]{20,}/g,
  'slack-token': /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  'stripe-key': /\b[rs]k_live_[A-Za-z0-9]{20,}\b/g,
  'google-api-key': /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g,
  'anthropic-key': /\bsk-ant-[A-Za-z0-9_-]{32,}/g,
  'openai-key': /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/g,
  // The password in a URL such as postgres://app:password@db; the user name and host stay.
  'url-password': /(?<=\b[a-z][a-z0-9+.-]*:\/\/[^\s:/?#@]*:)[^\s/?#@]+(?=@)/gi,
  jwt: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/g,
} satisfies Record<string, RegExp>;

export type BuiltInKind = keyof typeof BUILT_IN;
export const BUILT_IN_KINDS = Object.keys(BUILT_IN) as [BuiltInKind, ...BuiltInKind[]];

/** How many secrets of each kind were found. */
export type Findings = Map<string, number>;

export interface SecretScanner {
  /** The secrets in the arguments of a call: every string and field name, with no exceptions. */
  find(args: unknown): Findings;
  /**
   * A copy of what a server sent with each secret replaced by `[redacted:<kind>]`, in strings
   * and in field names. Binary data is left alone.
   */
  redact(value: unknown): { value: unknown; found: Findings };
}

export interface ScannerOptions {
  /** Built-in kinds to leave out. */
  disable?: readonly string[];
  /** Extra kinds, by name, as regular expression source. */
  patterns?: Readonly<Record<string, string>>;
}

export function compileScanner({ disable = [], patterns = {} }: ScannerOptions): SecretScanner {
  const kinds: [string, RegExp][] = [
    ...Object.entries(BUILT_IN).filter(([kind]) => !disable.includes(kind)),
    ...Object.entries(patterns).map(([kind, source]): [string, RegExp] => [
      kind,
      new RegExp(source, 'g'),
    ]),
  ];
  const scan = (value: unknown, skipBinary: boolean) => {
    const found: Findings = new Map();
    const rewrite = (text: string) => {
      let result = text;
      for (const [kind, pattern] of kinds) {
        result = result.replace(pattern, () => {
          found.set(kind, (found.get(kind) ?? 0) + 1);
          return `[redacted:${kind}]`;
        });
      }
      return result;
    };
    return { value: walk(value, rewrite, skipBinary), found };
  };
  return {
    redact: (value) => scan(value, true),
    find: (args) => scan(args, false).found,
  };
}

/** Why a custom pattern cannot be used, or undefined if it can. */
export function patternProblem(source: string): string | undefined {
  let pattern;
  try {
    pattern = new RegExp(source);
  } catch (error) {
    return (error as Error).message;
  }
  // A pattern that matches nothing at all would "redact" between every character.
  return pattern.test('') ? 'it matches an empty string' : undefined;
}

/** "2 github-token, 1 jwt", for logs and refusals. */
export function describeFindings(found: Findings): string {
  return [...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, count]) => `${String(count)} ${kind}`)
    .join(', ');
}

/** Applies `rewrite` to every string and field name in a JSON value. */
function walk(value: unknown, rewrite: (text: string) => string, skipBinary: boolean): unknown {
  if (typeof value === 'string') return rewrite(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, rewrite, skipBinary));
  if (value === null || typeof value !== 'object') return value;
  const names = new Map<string, number>();
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      const name = claim(rewrite(key), names);
      if (skipBinary && isBinary(value, key, item)) return [name, item];
      // Structured content is the server's own JSON, so no field in it is binary by definition.
      return [name, walk(item, rewrite, skipBinary && key !== 'structuredContent')];
    }),
  );
}

/**
 * Takes `name`, numbered if it is taken: two secrets of one kind redact to the same field name.
 * `taken` keeps the last number used for each name, so a server sending thousands of them
 * cannot make this slow.
 */
function claim(name: string, taken: Map<string, number>): string {
  let n = taken.get(name) ?? 1;
  let free = name;
  while (taken.has(free)) {
    n += 1;
    free = `${name} (${String(n)})`;
  }
  taken.set(name, n);
  if (free !== name) taken.set(free, 1);
  return free;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Whether a field is binary data as MCP defines it: the blob of a resource, or the data of an
 * image or audio block. A pattern matched inside base64 is noise, and rewriting it would
 * corrupt the file. Anything else under those names is text, and is scanned.
 */
function isBinary(parent: object, key: string, item: unknown): boolean {
  const binaryField =
    (key === 'blob' && 'uri' in parent) ||
    (key === 'data' && 'type' in parent && (parent.type === 'image' || parent.type === 'audio'));
  return binaryField && typeof item === 'string' && BASE64.test(item);
}
