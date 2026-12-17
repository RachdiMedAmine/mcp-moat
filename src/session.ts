import type { Audit, AuditEvent } from './audit.js';
import type { ArgumentMode, Label, TrifectaMode } from './config.js';
import type { Destination } from './destinations.js';
import { approvalQuestion, type Answer } from './question.js';
import { describeFindings, type SecretScanner } from './secrets.js';

/** One call that brings data in or sends it out: a tool call, a resource read, a prompt. */
export interface Operation {
  /** How the operation is named to the model and in logs, such as `post_comment`. */
  name: string;
  labels: ReadonlySet<Label>;
  /** The server the operation goes to, for the audit log. */
  server: string;
  /** The call's arguments, for the audit log. */
  args?: unknown;
  /** Where the call would send data, when the config says how to read that. */
  destination?: Destination | undefined;
}

export type SessionCheck =
  { trifecta: false } | { trifecta: true; untrustedFrom: string[]; privateFrom: string[] };

/**
 * What one session has seen so far. The state is a set of labels, each with the operations
 * that contributed it: the order they arrived in does not matter, because private data read
 * before an injection is just as exposed as private data read after it.
 */
export class Session {
  private readonly seen = new Map<Label, Set<string>>();

  /**
   * Judges an operation against what came before it, not counting its own labels. The first
   * call to a tool that is both untrusted and egress (a web fetch) is allowed: when it was
   * made, nothing untrusted had reached the model yet.
   */
  check(operation: Operation): SessionCheck {
    const untrustedFrom = this.contributors('untrusted');
    const privateFrom = this.contributors('private');
    if (!operation.labels.has('egress') || untrustedFrom.length === 0 || privateFrom.length === 0) {
      return { trifecta: false };
    }
    return { trifecta: true, untrustedFrom, privateFrom };
  }

  /**
   * Called when an operation is forwarded, before its result exists: from that moment its
   * output may reach the model, and a concurrent egress call must already see it.
   */
  record(operation: Operation): void {
    for (const label of operation.labels) {
      let names = this.seen.get(label);
      if (!names) this.seen.set(label, (names = new Set()));
      names.add(operation.name);
    }
  }

  private contributors(label: Label): string[] {
    return [...(this.seen.get(label) ?? [])];
  }
}

export type Admission =
  | { kind: 'forward' }
  | { kind: 'refuse'; reason: string }
  /**
   * `reason` is for logs; `question` shows the user the call itself. `remember` says whether
   * the user may also allow the call's destination until the session ends (ADR 0032).
   */
  | { kind: 'ask'; reason: string; question: string; remember: boolean };

/** How secrets in the arguments of egress calls are handled (ADR 0014). */
export interface SecretRule {
  mode: ArgumentMode;
  scanner: SecretScanner;
  /** Servers with `redaction: off`. */
  exempt: ReadonlySet<string>;
}

/** One reason to stop a call, and the mode that says what to do about it. */
interface Concern {
  by: 'session' | 'secrets';
  mode: TrifectaMode;
  reason: string;
}

/**
 * Applies the configured trifecta mode to a session. The caller forwards, refuses or asks the
 * user as told, and reports the user's answer back with `approved` or `declined`. Every
 * decision goes to the audit log first; one that cannot be recorded is refused.
 */
export class Guard {
  readonly session = new Session();
  /** Destinations the user allowed until the session ends, by server. */
  private readonly allowed = new Set<string>();

  constructor(
    private readonly mode: TrifectaMode,
    private readonly log: (line: string) => void,
    private readonly audit: Audit,
    private readonly secrets?: SecretRule,
  ) {}

  /**
   * Judges an operation on the session (the trifecta) and on the secrets in its arguments.
   * When both object, the stricter mode wins (block, then ask, then log) and the reasons are
   * given together, so the user decides once, knowing everything.
   */
  admit(operation: Operation): Admission {
    const concerns = this.concernsAbout(operation);
    const [first] = concerns;
    if (first === undefined) return this.forward(operation, this.unopposed(operation));

    const reason = concerns.map((concern) => concern.reason).join('; and ');
    const blocking = concerns.find((concern) => concern.mode === 'block');
    if (blocking) {
      this.log(`${heading(blocking)} block: ${reason}`);
      this.audit.record(call(operation, { decision: 'refused', by: blocking.by, reason }));
      return { kind: 'refuse', reason };
    }
    if (concerns.some((concern) => concern.mode === 'ask')) {
      this.audit.record(call(operation, { decision: 'asked', reason }));
      const question = approvalQuestion(operation, reason, this.secrets?.scanner);
      const remember =
        operation.destination?.place !== undefined &&
        concerns.some((concern) => concern.by === 'session');
      return { kind: 'ask', reason, question, remember };
    }
    this.log(`${heading(first)} log: ${reason}; allowed because the mode is "log"`);
    return this.forward(operation, { decision: 'forwarded', by: first.by, reason });
  }

  /**
   * Judges a call the user has answered in an earlier round (an `input_required` retry). The
   * session may have moved on since the question was put: the answer counts only if the call
   * would still be asked about for the same reason. Otherwise it is judged afresh, which can
   * mean asking again.
   */
  admitAnswered(operation: Operation, asked: string, answer: Answer): Admission {
    const concerns = this.concernsAbout(operation);
    const reason = concerns.map((concern) => concern.reason).join('; and ');
    const asksTheSame =
      reason === asked &&
      concerns.every((concern) => concern.mode === 'ask' || concern.mode === 'log');
    if (!asksTheSame) return this.admit(operation);
    if (answer === 'decline') {
      this.declined(operation, reason, 'declined by the user');
      return { kind: 'refuse', reason: `${reason}; declined by the user` };
    }
    const unrecorded = this.approved(operation, reason, answer === 'remember');
    return unrecorded === undefined ? { kind: 'forward' } : { kind: 'refuse', reason: unrecorded };
  }

  /**
   * Judges a further round of a call the user approved, after the server asked for input of
   * its own. It goes through without a new question while the reason is unchanged.
   */
  admitContinued(operation: Operation, approved: string): Admission {
    const concerns = this.concernsAbout(operation);
    const reason = concerns.map((concern) => concern.reason).join('; and ');
    const [first] = concerns;
    const unchanged =
      first !== undefined &&
      reason === approved &&
      concerns.every((concern) => concern.mode === 'ask' || concern.mode === 'log');
    if (!unchanged) return this.admit(operation);
    return this.forward(operation, {
      decision: 'forwarded',
      by: first.by,
      reason: `continues a call the user approved: ${reason}`,
    });
  }

  private concernsAbout(operation: Operation): Concern[] {
    const concerns: Concern[] = [];
    const check = this.session.check(operation);
    if (check.trifecta && operation.destination?.safe === undefined && !this.allows(operation)) {
      concerns.push({ by: 'session', mode: this.mode, reason: trifectaReason(operation, check) });
    }
    const secrets = this.secretsIn(operation);
    if (secrets !== undefined) concerns.push(secrets);
    return concerns;
  }

  /** A call nothing objects to. When only its destination made the difference, the log says so. */
  private unopposed(operation: Operation): Outcome {
    if (!this.session.check(operation).trifecta) return { decision: 'forwarded' };
    const safe = operation.destination?.safe;
    if (safe !== undefined) return { decision: 'forwarded', reason: SAFE_REASON[safe] };
    return this.allows(operation)
      ? { decision: 'forwarded', reason: SAFE_REASON.allowed }
      : { decision: 'forwarded' };
  }

  /** Whether the user allowed the call's destination until the session ends. */
  private allows(operation: Operation): boolean {
    const place = operation.destination?.place;
    return place !== undefined && this.allowed.has(`${operation.server}\n${place}`);
  }

  /** A secret on its way out through an egress call, if there is one. */
  private secretsIn(operation: Operation): Concern | undefined {
    const rule = this.secrets;
    if (rule === undefined || rule.mode === 'off' || rule.exempt.has(operation.server)) {
      return undefined;
    }
    if (!operation.labels.has('egress') || operation.args === undefined) return undefined;
    const found = rule.scanner.find(operation.args);
    if (found.size === 0) return undefined;
    return {
      by: 'secrets',
      mode: rule.mode,
      reason:
        `the arguments of ${operation.name} contain what looks like a secret ` +
        `(${describeFindings(found)}), and it can send data out`,
    };
  }

  private forward(operation: Operation, outcome: Outcome): Admission {
    this.audit.record(call(operation, outcome));
    if (this.audit.failure !== undefined) return { kind: 'refuse', reason: this.audit.failure };
    this.session.record(operation);
    return { kind: 'forward' };
  }

  /**
   * Records content that reached the client without a call, such as a server's tool
   * descriptions. There is nothing to refuse: it has already arrived.
   */
  observe(operation: Operation): void {
    this.audit.record({ event: 'observed', server: operation.server, operation: operation.name });
    this.session.record(operation);
  }

  /**
   * Returns a reason to refuse after all if the approval cannot be recorded. With `remember`,
   * later calls to the same server and destination need no question until the session ends,
   * whatever the session reads in the meantime. Secrets in them are still checked.
   */
  approved(operation: Operation, reason: string, remember = false): string | undefined {
    const place = remember ? operation.destination?.place : undefined;
    const why =
      place === undefined
        ? reason
        : `${reason}; and every call to the same destination until the session ends`;
    this.log(`trifecta ask: approved by the user: ${why}`);
    this.audit.record(answer(operation, 'approved', why));
    if (this.audit.failure !== undefined) return this.audit.failure;
    if (place !== undefined) this.allowed.add(`${operation.server}\n${place}`);
    this.session.record(operation);
    return undefined;
  }

  declined(operation: Operation, reason: string, why: string): void {
    this.log(`trifecta ask: ${why}: ${reason}`);
    this.audit.record(answer(operation, 'declined', `${why}: ${reason}`));
  }
}

type CallEvent = Extract<AuditEvent, { event: 'call' }>;
type Outcome = Omit<CallEvent, 'event' | 'server' | 'operation' | 'args'>;

const SAFE_REASON = {
  trusted: 'it goes to trusted destinations only',
  none: 'it names no destination',
  allowed: 'the user allowed this destination until the session ends',
};

function heading(concern: Concern): string {
  return concern.by === 'session' ? 'trifecta' : 'secrets';
}

/** The audit entry for a decision on an operation. */
export function call(operation: Operation, outcome: Outcome): CallEvent {
  const base = { event: 'call' as const, server: operation.server, operation: operation.name };
  return operation.args === undefined
    ? { ...base, ...outcome }
    : { ...base, args: operation.args, ...outcome };
}

function answer(
  operation: Operation,
  decision: 'approved' | 'declined',
  reason: string,
): AuditEvent {
  return {
    event: 'answer',
    server: operation.server,
    operation: operation.name,
    decision,
    reason,
  };
}

function trifectaReason(
  operation: Operation,
  check: Extract<SessionCheck, { trifecta: true }>,
): string {
  return (
    `this session has read untrusted content (${check.untrustedFrom.join(', ')}) and private ` +
    `data (${check.privateFrom.join(', ')}), and ${operation.name} can send data out`
  );
}
