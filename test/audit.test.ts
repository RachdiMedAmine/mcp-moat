import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditDirFor,
  AuditLog,
  digestOf,
  verifyAuditLog,
  type Audit,
  type AuditEvent,
} from '../src/audit.js';
import { loadOrCreateKey, verifySignature } from '../src/audit-key.js';
import { Guard } from '../src/session.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-audit-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const call = (operation: string, args?: unknown): AuditEvent => ({
  event: 'call',
  server: 's',
  operation,
  ...(args === undefined ? {} : { args }),
  decision: 'forwarded',
});

/** Writes a short session and returns its lines. */
async function session(fullArguments = false): Promise<string[]> {
  const log = AuditLog.open(dir, { fullArguments, log: () => undefined });
  log.record({ event: 'start', mode: 'gateway', servers: ['s'], version: '0', trifecta: 'block' });
  log.record(call('read_issue', { number: 7 }));
  log.record(call('post_comment', { body: 'secret' }));
  log.close();
  const [file] = await readdir(dir);
  return (await readFile(path.join(dir, file ?? ''), 'utf8')).trimEnd().split('\n');
}

const parse = (line: string | undefined) => JSON.parse(line ?? '') as Record<string, unknown>;
const join = (lines: string[]) => `${lines.join('\n')}\n`;

describe('AuditLog', () => {
  it('writes a chain that verifies and ends with an end entry', async () => {
    const lines = await session();
    expect(lines.map((line) => parse(line).event)).toEqual(['start', 'call', 'call', 'end']);
    expect(parse(lines[0])).toMatchObject({ seq: 0, prev: '0'.repeat(64) });
    expect(parse(lines[1]).prev).toBe(parse(lines[0]).hash);
    expect(verifyAuditLog(join(lines))).toEqual({ intact: true, entries: 4, closed: true });
  });

  it('writes arguments as a digest unless asked for them in full', async () => {
    const digested = await session();
    expect(parse(digested[2]).args).toBe(digestOf({ body: 'secret' }));
    expect(digested.join('\n')).not.toContain('secret');
    await rm(dir, { recursive: true });
    const full = await session(true);
    expect(parse(full[2]).args).toEqual({ body: 'secret' });
  });

  it('puts logs beside the config unless the config names a folder', () => {
    const config = path.join(dir, 'moat.yaml');
    expect(auditDirFor(config, undefined)).toBe(path.join(dir, 'moat.audit'));
    expect(auditDirFor(config, 'logs')).toBe(path.join(dir, 'logs'));
  });
});

describe('verifyAuditLog', () => {
  it('finds an edited entry', async () => {
    const lines = await session();
    lines[1] = lines[1]?.replace('read_issue', 'read_note') ?? '';
    expect(verifyAuditLog(join(lines))).toMatchObject({
      intact: false,
      line: 2,
      problem: 'its hash does not match its content',
    });
  });

  it('finds an edit that recomputes the entry hash but not the chain after it', async () => {
    const lines = await session();
    const forged: Record<string, unknown> = { ...parse(lines[1]), operation: 'read_note' };
    delete forged.hash;
    const { createHash } = await import('node:crypto');
    const { canonical } = await import('../src/canonical.js');
    const hash = createHash('sha256').update(canonical(forged)).digest('hex');
    lines[1] = JSON.stringify({ ...forged, hash });
    expect(verifyAuditLog(join(lines))).toMatchObject({
      line: 3,
      problem: 'does not follow the entry before it',
    });
  });

  it('finds a removed or reordered entry', async () => {
    const lines = await session();
    expect(verifyAuditLog(join([lines[0] ?? '', lines[2] ?? '', lines[3] ?? '']))).toMatchObject({
      line: 2,
      problem: 'expected entry 1',
    });
    expect(verifyAuditLog(join([lines[1] ?? '', lines[0] ?? '']))).toMatchObject({ line: 1 });
  });

  it('reports a log cut short as intact but not closed', async () => {
    const lines = await session();
    expect(verifyAuditLog(join(lines.slice(0, 2)))).toEqual({
      intact: true,
      entries: 2,
      closed: false,
    });
  });

  it('refuses lines that are not entries, and entries after the end', async () => {
    const lines = await session();
    expect(verifyAuditLog(join([...lines.slice(0, 2), '{"seq":']))).toMatchObject({
      line: 3,
      problem: 'not valid JSON',
    });
    expect(verifyAuditLog(join([...lines, lines[3] ?? '']))).toMatchObject({
      line: 5,
      problem: 'entry after the end of the session',
    });
  });
});

describe('Guard and the audit log', () => {
  const recording = (failure?: string) => {
    const events: AuditEvent[] = [];
    const audit: Audit = {
      record: (event) => events.push(event),
      failure,
      close: () => undefined,
    };
    return { audit, events };
  };
  const op = (name: string, labels: ('untrusted' | 'private' | 'egress')[], args?: unknown) => ({
    name,
    labels: new Set(labels),
    server: 's',
    ...(args === undefined ? {} : { args }),
  });

  it('records every decision, with the rule and reason for refusals', () => {
    const { audit, events } = recording();
    const guard = new Guard('block', () => undefined, audit);
    guard.admit(op('read_issue', ['untrusted'], { number: 7 }));
    guard.admit(op('read_secret', ['private']));
    guard.admit(op('post_comment', ['egress']));
    guard.observe(op('calc descriptions', ['untrusted']));
    expect(events).toEqual([
      {
        event: 'call',
        server: 's',
        operation: 'read_issue',
        args: { number: 7 },
        decision: 'forwarded',
      },
      { event: 'call', server: 's', operation: 'read_secret', decision: 'forwarded' },
      {
        event: 'call',
        server: 's',
        operation: 'post_comment',
        decision: 'refused',
        by: 'session',
        reason: expect.stringMatching(/read_issue.*read_secret/) as string,
      },
      { event: 'observed', server: 's', operation: 'calc descriptions' },
    ]);
  });

  it('records questions and answers in ask mode', () => {
    const { audit, events } = recording();
    const guard = new Guard('ask', () => undefined, audit);
    guard.admit(op('read_issue', ['untrusted']));
    guard.admit(op('read_secret', ['private']));
    const post = op('post_comment', ['egress']);
    const admission = guard.admit(post);
    if (admission.kind !== 'ask') throw new Error('expected a question');
    guard.approved(post, admission.reason);
    guard.declined(post, admission.reason, 'declined by the user');
    expect(
      events.slice(2).map((event) => [event.event, 'decision' in event && event.decision]),
    ).toEqual([
      ['call', 'asked'],
      ['answer', 'approved'],
      ['answer', 'declined'],
    ]);
  });

  it('refuses what it cannot record', () => {
    const { audit } = recording('the audit log cannot be written (disk full)');
    const guard = new Guard('block', () => undefined, audit);
    expect(guard.admit(op('read_issue', ['untrusted']))).toEqual({
      kind: 'refuse',
      reason: 'the audit log cannot be written (disk full)',
    });
    // Nothing was forwarded, so nothing counts towards the session.
    expect(guard.session.check(op('post', ['egress']))).toEqual({ trifecta: false });
  });
});

describe('signed logs', () => {
  async function signedSession(): Promise<{ lines: string[]; fingerprint: string }> {
    const { key } = loadOrCreateKey(path.join(dir, 'keys', 'moat.key'));
    const log = AuditLog.open(path.join(dir, 'logs'), {
      fullArguments: false,
      log: () => undefined,
      key,
    });
    log.record({
      event: 'start',
      mode: 'gateway',
      servers: ['s'],
      version: '0',
      trifecta: 'block',
    });
    log.record(call('read_issue', { number: 7 }));
    log.close();
    const [file] = await readdir(path.join(dir, 'logs'));
    const text = await readFile(path.join(dir, 'logs', file ?? ''), 'utf8');
    return { lines: text.trimEnd().split('\n'), fingerprint: key.fingerprint };
  }

  it('names the key in the first entry and signs every entry', async () => {
    const { lines, fingerprint } = await signedSession();
    expect(typeof parse(lines[0]).key).toBe('string');
    expect(parse(lines[1]).key).toBeUndefined();
    expect(lines.every((line) => typeof parse(line).sig === 'string')).toBe(true);
    expect(verifyAuditLog(join(lines))).toEqual({
      intact: true,
      entries: 3,
      closed: true,
      signer: fingerprint,
    });
  });

  it('finds a signature that does not match', async () => {
    const { lines } = await signedSession();
    const other = parse(lines[0]).sig;
    const swapped = lines.map((line, index) =>
      index === 1 ? JSON.stringify({ ...parse(line), sig: other }) : line,
    );
    expect(verifyAuditLog(join(swapped))).toMatchObject({
      intact: false,
      line: 2,
      problem: 'its signature does not match',
    });
  });

  it('refuses a signature in a log that names no key', async () => {
    const lines = await session();
    const signed = lines.map((line, index) =>
      index === 1 ? JSON.stringify({ ...parse(line), sig: 'AAAA' }) : line,
    );
    expect(verifyAuditLog(join(signed))).toMatchObject({
      intact: false,
      problem: 'signed, but the log names no key',
    });
  });

  it('keeps the key it created', () => {
    const file = path.join(dir, 'k', 'moat.key');
    const first = loadOrCreateKey(file);
    const again = loadOrCreateKey(file);
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.key.fingerprint).toBe(first.key.fingerprint);
    expect(first.key.fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });

  it('rejects malformed signatures and keys without throwing', () => {
    const { key } = loadOrCreateKey(path.join(dir, 'k2', 'moat.key'));
    const signature = key.sign('data');
    expect(verifySignature(key.publicKey, 'data', signature)).toBe(true);
    expect(verifySignature(key.publicKey, 'other', signature)).toBe(false);
    expect(verifySignature('not a key', 'data', signature)).toBe(false);
    expect(verifySignature(key.publicKey, 'data', '%%%')).toBe(false);
  });
});
