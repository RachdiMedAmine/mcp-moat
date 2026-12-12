import type { Destination } from './destinations.js';
import { isRecord } from './refusals.js';
import type { SecretScanner } from './secrets.js';
import type { Operation } from './session.js';

const MAX_VALUE_LENGTH = 300;
const MAX_ARGUMENTS = 20;
const MAX_DESTINATIONS = 10;

// Characters that end a line, reorder or hide text, or cannot be seen: controls, format
// characters, unusual spaces, and those Unicode says to ignore when displaying.
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/gu;

/** Text that stays on its line and hides nothing, whoever wrote it. */
function visible(text: string): string {
  return text.replace(
    UNSEEN,
    (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

function shown(value: unknown): string {
  const text = visible(JSON.stringify(value));
  if (text.length <= MAX_VALUE_LENGTH) return text;
  const missing = text.length - MAX_VALUE_LENGTH;
  return `${text.slice(0, MAX_VALUE_LENGTH)} ... (${String(missing)} more characters not shown)`;
}

/**
 * The question put to the user in `ask` mode. An attacker may have written the arguments, so
 * each is one quoted line that cannot pass for mcp-moat's own words (ADR 0018). It goes to the
 * client only: logs keep the reason and a digest of the arguments.
 */
export function approvalQuestion(
  operation: Operation,
  reason: string,
  scanner?: SecretScanner,
): string {
  const redact = (value: unknown) => (scanner ? scanner.redact(value).value : value);
  const args = redact(operation.args);
  const { destination } = operation;
  const lines = destination ? destinationLines(destination, redact) : [];
  // An argument shown in full as a destination is not repeated.
  const repeated = new Set(destination?.entries.flatMap(({ arg }) => arg.split('/')));
  const entries = (isRecord(args) ? Object.entries(args) : []).filter(
    ([name]) => !repeated.has(name),
  );
  lines.push(
    ...entries
      .slice(0, MAX_ARGUMENTS)
      .map(([name, value]) => `${argumentName(name)}: ${shown(value)}`),
  );
  if (entries.length > MAX_ARGUMENTS) {
    lines.push(`WARNING: ${String(entries.length - MAX_ARGUMENTS)} more arguments not shown`);
  }
  return [
    `mcp-moat is holding a call to ${visible(operation.name)}.`,
    ...(lines.length > 0 ? ['', ...lines] : []),
    '',
    `Why: ${visible(reason)}.`,
    'Allow this call?',
  ].join('\n');
}

/** A model can send any argument name, so an unusual one is quoted like a value. */
function argumentName(name: string): string {
  return /^[\w.-]{1,64}$/.test(name) ? name : shown(name);
}

/** Destinations are never shortened: the part left out could be the one that matters. */
function destinationLines({ entries }: Destination, redact: (value: unknown) => unknown): string[] {
  if (entries.length === 0) return ['To: no destination given'];
  const lines = entries.slice(0, MAX_DESTINATIONS).map(({ arg, value }) => {
    const text = JSON.stringify(redact(value));
    // Letters of other alphabets can look like plain ones in an address.
    const note = /[^\x20-\x7e]/.test(text) ? ' (WARNING: not plain ASCII)' : '';
    return `To (${arg}): ${visible(text)}${note}`;
  });
  if (entries.length > MAX_DESTINATIONS) {
    lines.push(`WARNING: ${String(entries.length - MAX_DESTINATIONS)} more destinations not shown`);
  }
  return lines;
}
