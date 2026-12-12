import type { Audit } from './audit.js';
import type { ResultMode } from './config.js';
import { describeFindings, type SecretScanner } from './secrets.js';

/**
 * Takes secrets out of what servers send back before the client, and so the model, sees them.
 * Every finding is recorded by kind and count, never by value (ADR 0014).
 */
export class Redactor {
  constructor(
    private readonly mode: ResultMode,
    private readonly scanner: SecretScanner,
    private readonly audit: Audit,
    private readonly log: (line: string) => void,
  ) {}

  /** `value` with its secrets replaced, or as it is in `log` and `off` modes. */
  apply<T>(server: string, operation: string, value: T): T {
    if (this.mode === 'off') return value;
    const { value: redacted, found } = this.scanner.redact(value);
    if (found.size === 0) return value;
    const redact = this.mode === 'redact';
    this.audit.record({
      event: 'redacted',
      server,
      operation,
      kinds: Object.fromEntries(found),
      decision: redact ? 'redacted' : 'logged',
    });
    this.log(
      redact
        ? `redacted ${describeFindings(found)} from ${operation}`
        : `found ${describeFindings(found)} in ${operation}; not redacted because the mode is "log"`,
    );
    // The walk copies the value's JSON shape, which is all a message is.
    return redact ? (redacted as T) : value;
  }
}
