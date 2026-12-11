import type { Audit, AuditEvent } from './audit.js';
import type { Label, TrifectaMode } from './config.js';

/** One call that brings data in or sends it out: a tool call, a resource read, a prompt. */
export interface Operation {
  /** How the operation is named to the model and in logs, such as `post_comment`. */
  name: string;
  labels: ReadonlySet<Label>;
  /** The server the operation goes to, for the audit log. */
  server: string;
  /** The call's arguments, for the audit log. */
  args?: unknown;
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
  { kind: 'forward' } | { kind: 'refuse'; reason: string } | { kind: 'ask'; reason: string };

/**
 * Applies the configured trifecta mode to a session. The caller forwards, refuses or asks the
 * user as told, and reports the user's answer back with `approved` or `declined`. Every
 * decision goes to the audit log first; one that cannot be recorded is refused.
 */
export class Guard {
  readonly session = new Session();

  constructor(
    private readonly mode: TrifectaMode,
    private readonly log: (line: string) => void,
    private readonly audit: Audit,
  ) {}

  admit(operation: Operation): Admission {
    const check = this.session.check(operation);
    if (!check.trifecta) {
      return this.forward(operation, { decision: 'forwarded' });
    }
    const reason = trifectaReason(operation, check);
    switch (this.mode) {
      case 'block':
        this.log(`trifecta block: ${reason}`);
        this.audit.record(call(operation, { decision: 'refused', by: 'session', reason }));
        return { kind: 'refuse', reason };
      case 'log':
        this.log(`trifecta log: ${reason}; allowed because the mode is "log"`);
        return this.forward(operation, { decision: 'forwarded', by: 'session', reason });
      case 'ask':
        this.audit.record(call(operation, { decision: 'asked', reason }));
        return { kind: 'ask', reason };
    }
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

  /** Returns a reason to refuse after all if the approval cannot be recorded. */
  approved(operation: Operation, reason: string): string | undefined {
    this.log(`trifecta ask: approved by the user: ${reason}`);
    this.audit.record(answer(operation, 'approved', reason));
    if (this.audit.failure !== undefined) return this.audit.failure;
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

/** The question put to the user in `ask` mode. */
export function approvalQuestion(reason: string): string {
  return `mcp-moat: ${reason}. Allow this call?`;
}
