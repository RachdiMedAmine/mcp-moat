import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { digestOf } from './audit.js';
import { canonical } from './canonical.js';
import { isRecord } from './refusals.js';
import { approvalQuestion } from './session.js';

/**
 * The key mcp-moat's question has in an `input_required` result, and the client's answer in
 * the retried request. Servers choose their own keys; this prefix keeps the two apart.
 */
export const APPROVAL_KEY = 'mcp-moat.approval';

const PREFIX = 'mcp-moat.v1.';
const DEFAULT_TTL_MS = 10 * 60 * 1000;

/** What an approval is about, sealed into the `requestState` the client echoes back. */
export interface ApprovalState {
  /** The operation as the model named it, such as `web__post_comment`. */
  operation: string;
  /** A digest of the arguments, so an approval cannot be reused for a different call. */
  args: string;
  /** Why the user was asked; the retry is approved only if the reason is still the same. */
  reason: string;
  /**
   * A server's own `requestState` and `inputResponses` on the request mcp-moat held, given
   * back to it unchanged once the user has answered (single-server mode).
   */
  inner?: { requestState?: unknown; inputResponses?: unknown };
  /**
   * Set on the state of a call the user already approved, which the server answered with an
   * `input_required` of its own: the next round continues that call without asking again.
   */
  approved?: true;
}

interface Sealed extends ApprovalState {
  nonce: string;
  expires: number;
}

/**
 * Seals approval state with an HMAC under a key that exists only in this session's memory, so
 * a state from another session, or one the client or model edited, is refused. Each state
 * can be used once and expires after ten minutes (ADR 0015).
 */
export class ApprovalSeal {
  private readonly key = randomBytes(32);
  private readonly used = new Set<string>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = DEFAULT_TTL_MS,
  ) {}

  mint(state: ApprovalState): string {
    const sealed: Sealed = {
      ...state,
      nonce: randomBytes(16).toString('hex'),
      expires: this.now() + this.ttlMs,
    };
    const body = Buffer.from(canonical(sealed)).toString('base64url');
    return `${PREFIX}${body}.${this.mac(body)}`;
  }

  /** The state sealed in `value`, or why it cannot be used. Using it spends it. */
  open(value: unknown): { state: ApprovalState } | { problem: string } {
    if (typeof value !== 'string' || !value.startsWith(PREFIX)) {
      return { problem: 'it carries no approval state from mcp-moat' };
    }
    const [body = '', mac = ''] = value.slice(PREFIX.length).split('.');
    const expected = Buffer.from(this.mac(body));
    const given = Buffer.from(mac);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { problem: 'its approval state was altered or comes from another session' };
    }
    const sealed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Sealed;
    if (sealed.expires < this.now()) return { problem: 'its approval has expired' };
    if (this.used.has(sealed.nonce)) return { problem: 'its approval was already used' };
    this.used.add(sealed.nonce);
    const { operation, args, reason, inner, approved } = sealed;
    return {
      state: {
        operation,
        args,
        reason,
        ...(inner === undefined ? {} : { inner }),
        ...(approved === undefined ? {} : { approved }),
      },
    };
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(body).digest('base64url');
  }
}

/**
 * A 2026-07-28 request's client capabilities, which it carries in its `_meta` instead of an
 * `initialize` handshake; undefined for a request of an earlier revision.
 */
export function modernCapabilities(params: unknown): { capabilities: unknown } | undefined {
  const meta = isRecord(params) ? params._meta : undefined;
  if (!isRecord(meta)) return undefined;
  const version = meta['io.modelcontextprotocol/protocolVersion'];
  // Revisions are dates, so they compare as strings.
  if (typeof version !== 'string' || version < '2026-07-28') return undefined;
  return { capabilities: meta['io.modelcontextprotocol/clientCapabilities'] };
}

/** Whether a request carries mcp-moat's approval round: its answer or its state. */
export function carriesApproval(params: Record<string, unknown>): boolean {
  const answers = params.inputResponses;
  return (
    (isRecord(answers) && APPROVAL_KEY in answers) ||
    (typeof params.requestState === 'string' && params.requestState.startsWith(PREFIX))
  );
}

/** The user's answer to mcp-moat's question, from a retried request's `inputResponses`. */
export function approvalAnswer(inputResponses: unknown): 'accept' | 'decline' {
  const answer = isRecord(inputResponses) ? inputResponses[APPROVAL_KEY] : undefined;
  // Anything but an explicit accept refuses, as with a 2025 elicitation (ADR 0004).
  return isRecord(answer) && answer.action === 'accept' ? 'accept' : 'decline';
}

/** The question mcp-moat embeds in an `input_required` result. */
export function approvalRequest(reason: string) {
  return {
    method: 'elicitation/create' as const,
    params: {
      mode: 'form' as const,
      message: approvalQuestion(reason),
      requestedSchema: { type: 'object' as const, properties: {} },
    },
  };
}

/** Whether a retry is for the same call the user was asked about. */
export function sameCall(state: ApprovalState, operation: string, args: unknown): boolean {
  return state.operation === operation && state.args === digestOf(args ?? {});
}
