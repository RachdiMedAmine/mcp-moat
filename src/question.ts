import { isRecord } from './refusals.js';
import type { SecretScanner } from './secrets.js';
import type { Operation } from './session.js';

const MAX_VALUE_LENGTH = 300;
const MAX_ARGUMENTS = 20;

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
  const args = scanner ? scanner.redact(operation.args).value : operation.args;
  const entries = isRecord(args) ? Object.entries(args) : [];
  const lines = entries
    .slice(0, MAX_ARGUMENTS)
    .map(([name, value]) => `${argumentName(name)}: ${shown(value)}`);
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
