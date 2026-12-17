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

/** The field of the form below, and the values that let the call through. */
const ANSWER = 'allow';
const YES = 'yes';
const REMEMBER = 'yes, and to this destination until the session ends';

/** What the user answered: no, yes, or yes for every call to the same destination. */
export type Answer = 'decline' | 'accept' | 'remember';

/**
 * The elicitation that puts a question to the user. A client may shorten the message: Claude
 * Code shows its first three lines. So the one field repeats what is sent and why in its
 * description, which is shown in full. It is filled in with "no", because pressing Enter
 * through a form must not let a call out (ADR 0025).
 */
export function approvalForm(question: string, remember = false) {
  // Without the first line, which is always shown, and the last, which the field replaces.
  const details = question.split('\n').slice(1, -1).filter(Boolean).join('\n');
  return {
    message: question,
    requestedSchema: {
      type: 'object' as const,
      properties: {
        [ANSWER]: {
          type: 'string' as const,
          title: 'Allow',
          description: details,
          // Offered only when mcp-moat can tell one destination from another (ADR 0032).
          enum: remember ? ['no', YES, REMEMBER] : ['no', YES],
          default: 'no',
        },
      },
    },
  };
}

/**
 * Whether an elicitation result lets the call through: only an explicit accept does (ADR 0004).
 * A client that does not show the field may leave it out. If it is there, it has to say yes.
 */
export function allows(answer: unknown): boolean {
  return answerOf(answer) !== 'decline';
}

/** The user's answer to the form; anything but an explicit yes is no. */
export function answerOf(answer: unknown): Answer {
  if (!isRecord(answer) || answer.action !== 'accept') return 'decline';
  const { content } = answer;
  if (!isRecord(content) || !(ANSWER in content) || content[ANSWER] === YES) return 'accept';
  return content[ANSWER] === REMEMBER ? 'remember' : 'decline';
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
