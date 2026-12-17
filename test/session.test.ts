import { describe, expect, it } from 'vitest';
import type { ArgumentMode, Label, TrifectaMode } from '../src/config.js';
import { noAudit, type AuditEvent } from '../src/audit.js';
import { compileScanner } from '../src/secrets.js';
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

  it('lets egress to a safe destination through, and says so in the audit log', () => {
    const entries: AuditEvent[] = [];
    const audit = { ...noAudit, record: (event: AuditEvent) => entries.push(event) };
    const g = new Guard('block', () => undefined, audit);
    const trusted: Operation = { ...post, destination: { entries: [], safe: 'trusted' } };
    const unclear: Operation = { ...post, destination: { entries: [] } };
    for (const operation of [trusted, issue, secret, trusted, unclear]) g.admit(operation);
    const trustedOnly = 'it goes to trusted destinations only';
    expect(
      entries.flatMap((entry) => (entry.event === 'call' ? [[entry.decision, entry.reason]] : [])),
    ).toEqual([
      // Nothing to explain yet: any destination was fine.
      ['forwarded', undefined],
      ['forwarded', undefined],
      ['forwarded', undefined],
      ['forwarded', trustedOnly],
      ['refused', expect.stringContaining('untrusted content')],
    ]);
  });

  it('forwards and records calls that complete no trifecta', () => {
    const lines: string[] = [];
    const g = new Guard('block', (line) => lines.push(line), noAudit);
    expect(g.admit(post)).toEqual({ kind: 'forward' });
    expect(g.admit(issue)).toEqual({ kind: 'forward' });
    expect(lines).toEqual([]);
  });
});

describe('Guard secret checks', () => {
  // Built at run time so no file in the repository looks like it holds a real token.
  const token = `ghp_${'aB3'.repeat(12)}`;
  const scanner = compileScanner({});
  const guard = (
    secrets: ArgumentMode,
    trifecta: TrifectaMode = 'block',
    exempt: string[] = [],
  ) => {
    const lines: string[] = [];
    const g = new Guard(trifecta, (line) => lines.push(line), noAudit, {
      mode: secrets,
      scanner,
      exempt: new Set(exempt),
    });
    return { g, lines };
  };
  const leak = { ...post, args: { body: `here: ${token}` } };

  it('refuses a secret on its way out in block mode, naming its kind only', () => {
    const { g, lines } = guard('block');
    const admission = g.admit(leak);
    expect(admission).toMatchObject({ kind: 'refuse' });
    expect(JSON.stringify(admission)).toContain('1 github-token');
    expect(JSON.stringify([admission, lines])).not.toContain(token);
  });

  it.each([
    ['a field name', { headers: { [token]: '' } }],
    ['a field that usually holds file data', { uri: 'file:///k', blob: token }],
  ])('refuses a secret hidden in %s', (_, args) => {
    expect(guard('block').g.admit({ ...post, args })).toMatchObject({ kind: 'refuse' });
  });

  it('refuses a secret whatever the destination', () => {
    const destination = { entries: [], safe: 'trusted' as const };
    expect(guard('block').g.admit({ ...leak, destination })).toMatchObject({ kind: 'refuse' });
  });

  it('asks in ask mode and lets it through in log and off modes', () => {
    expect(guard('ask').g.admit(leak)).toMatchObject({ kind: 'ask' });
    const logged = guard('log');
    expect(logged.g.admit(leak)).toEqual({ kind: 'forward' });
    expect(logged.lines.join()).toMatch(/^secrets log: .*github-token/);
    expect(guard('off').g.admit(leak)).toEqual({ kind: 'forward' });
  });

  it('checks only egress calls, and not servers exempted from it', () => {
    const { g } = guard('block');
    expect(g.admit({ ...secret, args: { body: token } })).toEqual({ kind: 'forward' });
    expect(guard('block', 'block', ['s']).g.admit(leak)).toEqual({ kind: 'forward' });
  });

  it('gives both reasons when the trifecta and a secret object, and the stricter mode wins', () => {
    const { g } = guard('block', 'ask');
    g.admit(issue);
    g.admit(secret);
    const admission = g.admit(leak);
    expect(admission).toMatchObject({ kind: 'refuse' });
    expect(JSON.stringify(admission)).toMatch(/untrusted content.*; and the arguments/);

    const asking = guard('ask', 'log').g;
    expect(asking.admit(leak)).toMatchObject({ kind: 'ask' });
  });
});

describe('Guard answers from an earlier round', () => {
  const primedGuard = (mode: TrifectaMode = 'ask') => {
    const g = new Guard(mode, () => undefined, noAudit);
    g.admit(issue);
    g.admit(secret);
    return g;
  };
  const asked = (g: Guard) => {
    const admission = g.admit(post);
    if (admission.kind !== 'ask') throw new Error('expected a question');
    return admission.reason;
  };

  it('forwards an accepted call and records it, or refuses a declined one', () => {
    const g = primedGuard();
    expect(g.admitAnswered(post, asked(g), 'accept')).toEqual({ kind: 'forward' });
    expect(g.admitAnswered(post, asked(g), 'decline')).toMatchObject({
      kind: 'refuse',
      reason: expect.stringMatching(/declined by the user$/) as string,
    });
  });

  describe('allowing a destination until the session ends', () => {
    const to = (repo: string, labels: Label[] = ['egress']): Operation => ({
      ...op('github__add_issue_comment', ...labels),
      server: 'github',
      args: { owner: 'me', repo, body: 'x' },
      destination: { entries: [], place: `["me/${repo}"]` },
    });
    const questionOf = (g: Guard, operation: Operation) => {
      const admission = g.admit(operation);
      if (admission.kind !== 'ask') throw new Error('expected a question');
      return admission;
    };

    it('asks once for each destination, then lets calls to it through', () => {
      const g = primedGuard();
      const first = questionOf(g, to('notes'));
      expect(first.remember).toBe(true);
      expect(g.admitAnswered(to('notes'), first.reason, 'remember')).toEqual({ kind: 'forward' });
      expect(g.admit(to('notes'))).toEqual({ kind: 'forward' });
      // Another destination, and the same one on another server, are asked about again.
      expect(g.admit(to('site'))).toMatchObject({ kind: 'ask' });
      expect(g.admit({ ...to('notes'), server: 'other' })).toMatchObject({ kind: 'ask' });
    });

    it('remembers nothing on a plain yes', () => {
      const g = primedGuard();
      g.admitAnswered(to('notes'), questionOf(g, to('notes')).reason, 'accept');
      expect(g.admit(to('notes'))).toMatchObject({ kind: 'ask' });
    });

    it('is not offered when the destination is not certain', () => {
      const g = primedGuard();
      expect(questionOf(g, { ...to('notes'), destination: { entries: [] } }).remember).toBe(false);
      // A remember answer to such a call is a plain yes.
      const unclear = { ...to('notes'), destination: { entries: [] } };
      g.admitAnswered(unclear, questionOf(g, unclear).reason, 'remember');
      expect(g.admit(unclear)).toMatchObject({ kind: 'ask' });
    });

    it('still checks secrets on the way to an allowed destination', () => {
      const scanner = compileScanner({});
      const g = new Guard('ask', () => undefined, noAudit, {
        mode: 'ask',
        scanner,
        exempt: new Set(),
      });
      g.admit(issue);
      g.admit(secret);
      g.admitAnswered(to('notes'), questionOf(g, to('notes')).reason, 'remember');
      const leak = {
        ...to('notes'),
        args: { owner: 'me', repo: 'notes', body: `ghp_${'aB3'.repeat(12)}` },
      };
      const admission = questionOf(g, leak);
      expect(admission.reason).toMatch(/looks like a secret/);
      expect(admission.reason).not.toMatch(/untrusted content/);
      expect(admission.remember).toBe(false);
    });

    it('does nothing in block mode, which never asks', () => {
      const g = primedGuard('block');
      expect(g.admit(to('notes'))).toMatchObject({ kind: 'refuse' });
    });
  });

  it('asks again when the reason has changed since the question', () => {
    const g = primedGuard();
    expect(g.admitAnswered(post, 'an older reason', 'accept')).toMatchObject({ kind: 'ask' });
  });

  it('lets later rounds of an approved call through while the reason holds', () => {
    const g = primedGuard();
    const reason = asked(g);
    expect(g.admitContinued(post, reason)).toEqual({ kind: 'forward' });
    expect(g.admitContinued(post, 'an older reason')).toMatchObject({ kind: 'ask' });
    // A call that no longer needs a question is judged as any call.
    expect(new Guard('ask', () => undefined, noAudit).admitContinued(post, reason)).toEqual({
      kind: 'forward',
    });
  });
});
