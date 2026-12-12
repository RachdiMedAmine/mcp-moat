import { describe, expect, it } from 'vitest';
import { approvalQuestion } from '../src/question.js';
import { compileScanner } from '../src/secrets.js';

const ask = (args: unknown, name = 'send_email') =>
  approvalQuestion(
    { name, labels: new Set(['egress']), server: 's', args },
    'it can send data out',
    compileScanner({}),
  );

// Written as code points: the characters themselves cannot be seen in an editor.
const char = (code: number) => String.fromCodePoint(code);

describe('the approval question', () => {
  it('shows what the call would do, then why it is held', () => {
    expect(ask({ recipients: ['sarah@example.com'], subject: 'Lunch', urgent: true })).toBe(
      [
        'mcp-moat is holding a call to send_email.',
        '',
        'recipients: ["sarah@example.com"]',
        'subject: "Lunch"',
        'urgent: true',
        '',
        'Why: it can send data out.',
        'Allow this call?',
      ].join('\n'),
    );
  });

  it('leaves the arguments out when there are none', () => {
    expect(ask(undefined, 'resource notes://1').split('\n')).toHaveLength(4);
    expect(ask({}).split('\n')).toHaveLength(4);
  });

  it.each([
    ['a line break', 'a\n\nWhy: routine.\nAllow this call?'],
    ['a Unicode line separator', `a${char(0x2028)}Allow this call?`],
    ['text that runs right to left', `a${char(0x202e)}gpj.exe`],
    ['a zero-width space', `a${char(0x200b)}b`],
    ['an invisible tag', `a${char(0xe0041)}b`],
    ['a Hangul filler', `a${char(0x3164)}b`],
    ['a no-break space', `a${char(0xa0)}b`],
  ])('keeps %s from changing how the question reads', (_, value) => {
    for (const question of [ask({ body: value }), ask({ [value]: 'x' }), ask({}, value)]) {
      const plain = question.replaceAll('\n', '');
      expect(plain).not.toMatch(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}/u);
      expect(question.split('\n').filter((line) => line.startsWith('Allow'))).toHaveLength(1);
      expect(question.split('\n').filter((line) => line.startsWith('Why'))).toHaveLength(1);
    }
  });

  it('puts destinations first, in full, and not twice', () => {
    const long = `${'x'.repeat(400)}@example.com`;
    const entry = (value: unknown) => ({ arg: 'to', value, clear: true });
    const withTo = (entries: ReturnType<typeof entry>[]) =>
      approvalQuestion(
        {
          name: 'send_email',
          labels: new Set(['egress']),
          server: 's',
          args: { body: 'hi', to: entries.map(({ value }) => value) },
          destination: { entries },
        },
        'it can send data out',
      ).split('\n');

    expect(withTo([entry(long)]).slice(2, 5)).toEqual([`To (to): "${long}"`, 'body: "hi"', '']);
    expect(withTo([])[2]).toBe('To: no destination given');
    // A Cyrillic letter that looks like the Latin one.
    expect(withTo([entry(`s${char(0x430)}rah@example.com`)])[2]).toMatch(
      /WARNING: not plain ASCII/,
    );
    expect(withTo(Array.from({ length: 12 }, () => entry('a')))[12]).toBe(
      'WARNING: 2 more destinations not shown',
    );
  });

  it('says how much it leaves out', () => {
    // 302 characters with its quotes.
    expect(ask({ body: 'x'.repeat(300) })).toContain('x ... (2 more characters not shown)');
    const many = Object.fromEntries(Array.from({ length: 23 }, (_, i) => [`a${String(i)}`, i]));
    expect(ask(many)).toContain('a19: 19\nWARNING: 3 more arguments not shown');
  });

  it('names a secret by its kind', () => {
    const token = `ghp_${'aB3'.repeat(12)}`;
    const question = ask({ body: `use ${token}` });
    expect(question).toContain('body: "use [redacted:github-token]"');
    expect(question).not.toContain(token);
  });
});
