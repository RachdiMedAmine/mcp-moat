import { describe, expect, it } from 'vitest';
import type { Label, TrifectaMode } from '../src/config.js';
import { noAudit } from '../src/audit.js';
import { Guard, Session, type Operation } from '../src/session.js';

const op = (name: string, ...labels: Label[]): Operation => ({
  name,
  labels: new Set(labels),
  server: 's',
});

const issue = op('read_issue', 'untrusted');
const secret = op('read_secret', 'private');
const post = op('post_comment', 'egress');
const fetch = op('fetch', 'untrusted', 'egress');
const sql = op('execute_sql', 'untrusted', 'private', 'egress');
const plain = op('get_time');

/** Runs a sequence through a session that records every call, returning each verdict. */
const run = (...operations: Operation[]) => {
  const session = new Session();
  return operations.map((operation) => {
    const check = session.check(operation);
    session.record(operation);
    return check.trifecta;
  });
};

describe('Session', () => {
  it.each([
    ['untrusted, private, egress', [issue, secret, post], [false, false, true]],
    ['private, untrusted, egress', [secret, issue, post], [false, false, true]],
    ['egress before the rest', [post, issue, secret], [false, false, false]],
    ['no untrusted content', [secret, post, post], [false, false, false]],
    ['no private data', [issue, post, plain], [false, false, false]],
    [
      'unlabelled calls in between',
      [issue, plain, secret, plain, post],
      [false, false, false, false, true],
    ],
    // fetch brings in the injection itself, but the call that did so was made before it.
    ['a first fetch after a private read', [secret, fetch, fetch], [false, false, true]],
    // One call can complete the set: the next egress call is the dangerous one.
    ['a tool with all three labels', [sql, sql], [false, true]],
  ])('%s', (_, operations, expected) => {
    expect(run(...operations)).toEqual(expected);
  });

  it('names the operations that contributed each label', () => {
    const session = new Session();
    for (const operation of [issue, op('read_pr', 'untrusted'), secret, issue]) {
      session.record(operation);
    }
    expect(session.check(post)).toEqual({
      trifecta: true,
      untrustedFrom: ['read_issue', 'read_pr'],
      privateFrom: ['read_secret'],
    });
  });
});

describe('Guard', () => {
  const guard = (mode: TrifectaMode) => {
    const lines: string[] = [];
    const g = new Guard(mode, (line) => lines.push(line), noAudit);
    g.admit(issue);
    g.admit(secret);
    return { g, lines };
  };

  it('refuses in block mode, naming the contributors, and records nothing', () => {
    const { g, lines } = guard('block');
    const admission = g.admit(fetch);
    expect(admission).toEqual({
      kind: 'refuse',
      reason:
        'this session has read untrusted content (read_issue) and private data ' +
        '(read_secret), and fetch can send data out',
    });
    expect(lines).toEqual([expect.stringMatching(/^trifecta block: /)]);
    // The refused fetch never ran, so it did not bring anything in.
    expect(g.session.check(post)).toMatchObject({ untrustedFrom: ['read_issue'] });
  });

  it('forwards and records in log mode, saying it would have blocked', () => {
    const { g, lines } = guard('log');
    expect(g.admit(fetch)).toEqual({ kind: 'forward' });
    expect(lines).toEqual([expect.stringMatching(/^trifecta log: .*allowed because/)]);
    expect(g.session.check(post)).toMatchObject({ untrustedFrom: ['read_issue', 'fetch'] });
  });

  it('asks in ask mode, recording only once approved', () => {
    const { g, lines } = guard('ask');
    const admission = g.admit(fetch);
    expect(admission.kind).toBe('ask');
    expect(g.session.check(post)).toMatchObject({ untrustedFrom: ['read_issue'] });
    if (admission.kind !== 'ask') return;
    expect(g.approved(fetch, admission.reason)).toBeUndefined();
    expect(g.session.check(post)).toMatchObject({ untrustedFrom: ['read_issue', 'fetch'] });
    g.declined(fetch, admission.reason, 'declined by the user');
    expect(lines).toEqual([
      expect.stringMatching(/^trifecta ask: approved by the user: /),
      expect.stringMatching(/^trifecta ask: declined by the user: /),
    ]);
  });

  it('records content that arrived without a call, without logging', () => {
    const lines: string[] = [];
    const g = new Guard('block', (line) => lines.push(line), noAudit);
    g.observe(op('calc descriptions', 'untrusted'));
    g.admit(secret);
    expect(g.admit(post)).toMatchObject({ kind: 'refuse' });
    expect(g.session.check(post)).toMatchObject({ untrustedFrom: ['calc descriptions'] });
    expect(lines).toEqual([expect.stringMatching(/^trifecta block: /)]);
  });

  it('forwards and records calls that complete no trifecta', () => {
    const lines: string[] = [];
    const g = new Guard('block', (line) => lines.push(line), noAudit);
    expect(g.admit(post)).toEqual({ kind: 'forward' });
    expect(g.admit(issue)).toEqual({ kind: 'forward' });
    expect(lines).toEqual([]);
  });
});
