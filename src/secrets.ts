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
  /** The secrets in every string inside `value`. */
  find(value: unknown): Findings;
  /** A copy of `value` with each secret replaced by `[redacted:<kind>]`. */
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
  const redact = (value: unknown) => {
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
    return { value: walk(value, rewrite), found };
  };
  return { redact, find: (value) => redact(value).found };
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

/**
 * Applies `rewrite` to every string in a JSON value. Base64 payloads (resource blobs, image and
 * audio data) are left alone: a pattern matched inside base64 is noise, and rewriting it would
 * corrupt the file.
 */
function walk(value: unknown, rewrite: (text: string) => string): unknown {
  if (typeof value === 'string') return rewrite(value);
  if (Array.isArray(value)) return value.map((item) => walk(item, rewrite));
  if (value === null || typeof value !== 'object') return value;
  const binary = 'type' in value && (value.type === 'image' || value.type === 'audio');
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'blob' || (binary && key === 'data') ? item : walk(item, rewrite),
    ]),
  );
}
