import { createHash, randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import path from 'node:path';
import { fingerprintOf, verifySignature, type SigningKey } from './audit-key.js';
import { canonical } from './canonical.js';
import type { TrifectaMode } from './config.js';

/** Everything mcp-moat decides, as it is written to the audit log. */
export type AuditEvent =
  | {
      event: 'start';
      mode: 'gateway' | 'proxy';
      servers: string[];
      version: string;
      trifecta: TrifectaMode;
    }
  | {
      event: 'call';
      server: string;
      /** The name the model used: a tool, `resource <uri>` or `prompt <name>`. */
      operation: string;
      /** Written as a digest unless the config asks for arguments in full. */
      args?: unknown;
      decision: 'forwarded' | 'refused' | 'asked';
      /** What refused it, or for a call forwarded in `log` mode, the rule that would have. */
      by?: 'policy' | 'pin' | 'session' | 'secrets' | 'audit';
      reason?: string;
    }
  | {
      event: 'answer';
      server: string;
      operation: string;
      decision: 'approved' | 'declined';
      reason: string;
    }
  | { event: 'observed'; server: string; operation: string }
  | {
      event: 'redacted';
      server: string;
      /** What the secrets came back from: a tool, resource or prompt, or `log message`. */
      operation: string;
      /** How many of each kind; never the secrets themselves. */
      kinds: Record<string, number>;
      decision: 'redacted' | 'logged';
    }
  | { event: 'pinned'; server: string; tools: string[] }
  | {
      event: 'pin-change';
      server: string;
      tool: string;
      change: 'new' | 'changed';
      fields: string[];
      decision: 'withheld' | 'allowed';
    }
  | { event: 'end' };

export interface Audit {
  record(event: AuditEvent): void;
  /** Set once a write has failed; from then on mcp-moat refuses what it cannot record. */
  readonly failure: string | undefined;
  close(): void;
}

/** For runs without a config, and for tests that are not about the log. */
export const noAudit: Audit = {
  record: () => undefined,
  failure: undefined,
  close: () => undefined,
};

/** The `prev` of a log's first entry. */
export const GENESIS = '0'.repeat(64);

const hashOf = (entry: Record<string, unknown>) =>
  createHash('sha256').update(canonical(entry)).digest('hex');

export function digestOf(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`;
}

/**
 * One session's audit log: a JSON Lines file in which each entry carries the hash of the one
 * before it, so an entry edited or removed anywhere but at the end breaks the chain. With a key,
 * each hash is also signed, and the first entry names the public key (ADR 0028). Writes are
 * synchronous, so an entry is on disk before the call it describes is forwarded.
 */
export class AuditLog implements Audit {
  failure: string | undefined;
  private seq = 0;
  private prev = GENESIS;
  private closed = false;

  private constructor(
    readonly file: string,
    private readonly fd: number,
    private readonly session: string,
    private readonly fullArguments: boolean,
    private readonly log: (line: string) => void,
    private readonly key: SigningKey | undefined,
  ) {}

  /** Creates the log for a new session in `dir`; throws if it cannot be created. */
  static open(
    dir: string,
    options: { fullArguments: boolean; log: (line: string) => void; key?: SigningKey },
  ): AuditLog {
    mkdirSync(dir, { recursive: true });
    const session = randomBytes(8).toString('hex');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const file = path.join(dir, `${stamp}-${session}.jsonl`);
    // "wx": a file that already exists is never appended to, so each file holds one chain.
    const fd = openSync(file, 'wx');
    return new AuditLog(file, fd, session, options.fullArguments, options.log, options.key);
  }

  record(event: AuditEvent): void {
    if (this.closed || this.failure !== undefined) return;
    const recorded =
      event.event === 'call' && event.args !== undefined && !this.fullArguments
        ? { ...event, args: digestOf(event.args) }
        : event;
    const entry = {
      seq: this.seq,
      time: new Date().toISOString(),
      session: this.session,
      ...recorded,
      ...(this.seq === 0 && this.key ? { key: this.key.publicKey } : {}),
      prev: this.prev,
    };
    const hash = hashOf(entry);
    const signature = this.key ? { sig: this.key.sign(hash) } : {};
    try {
      writeSync(this.fd, `${JSON.stringify({ ...entry, hash, ...signature })}\n`);
    } catch (error) {
      this.failure = `the audit log cannot be written (${(error as Error).message})`;
      this.log(this.failure);
      return;
    }
    this.seq += 1;
    this.prev = hash;
  }

  close(): void {
    if (this.closed) return;
    this.record({ event: 'end' });
    this.closed = true;
    closeSync(this.fd);
  }
}

export type Verification =
  | {
      intact: true;
      entries: number;
      closed: boolean;
      /** The fingerprint of the key that signed every entry, if the log is signed. */
      signer?: string;
    }
  | { intact: false; entries: number; line: number; problem: string };

/**
 * An entry as it is stored. A log that is not signed, or signed by a key nobody checked, can be
 * forged whole with valid hashes (ADR 0028): readers treat every field as unknown rather than
 * trusting its shape.
 */
export type StoredEntry = Record<string, unknown>;

/**
 * Reads one log file and checks its chain. It catches entries edited, removed or reordered
 * anywhere but at the end. A log cut short loses its `end` entry, which is reported, but
 * cannot be told apart from a process that stopped without closing it. `entries` holds the
 * entries up to the first break only: nothing after it can be trusted.
 */
export function readAuditLog(source: string): {
  entries: StoredEntry[];
  verification: Verification;
} {
  const lines = source.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const entries: StoredEntry[] = [];
  let prev = GENESIS;
  let closed = false;
  let publicKey: string | undefined;
  for (const [index, line] of lines.entries()) {
    const broken = (problem: string) => ({
      entries,
      verification: { intact: false as const, entries: index, line: index + 1, problem },
    });
    if (closed) return broken('entry after the end of the session');
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return broken('not valid JSON');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return broken('not an object');
    }
    const { hash, sig, ...entry } = parsed as Record<string, unknown>;
    if (entry.seq !== index) return broken(`expected entry ${String(index)}`);
    if (entry.prev !== prev) return broken('does not follow the entry before it');
    if (hash !== hashOf(entry)) return broken('its hash does not match its content');
    if (index === 0 && entry.key !== undefined) {
      if (typeof entry.key !== 'string') return broken('its key is not a key');
      publicKey = entry.key;
    }
    // The first entry decides: a signed log needs every signature, an unsigned one has none.
    if (publicKey === undefined) {
      if (sig !== undefined) return broken('signed, but the log names no key');
    } else if (typeof sig !== 'string' || !verifySignature(publicKey, hash, sig)) {
      return broken('its signature does not match');
    }
    entries.push(parsed as StoredEntry);
    prev = hash;
    closed = entry.event === 'end';
  }
  const signer = publicKey === undefined ? {} : { signer: fingerprintOf(publicKey) };
  return { entries, verification: { intact: true, entries: lines.length, closed, ...signer } };
}

export function verifyAuditLog(source: string): Verification {
  return readAuditLog(source).verification;
}

export function verifyAuditFile(file: string): Verification {
  return verifyAuditLog(readFileSync(file, 'utf8'));
}

/** Where a config's audit logs go unless it names a folder: beside it. */
export function auditDirFor(configPath: string, configured: string | undefined): string {
  const dir = path.dirname(configPath);
  if (configured !== undefined) return path.resolve(dir, configured);
  return path.join(dir, `${path.basename(configPath, path.extname(configPath))}.audit`);
}
