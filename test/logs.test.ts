import { describe, expect, it } from 'vitest';
import { formatEntry, parseTime, TimeError } from '../src/logs-command.js';

const NOW = Date.parse('2026-12-12T12:00:00Z');

describe('parseTime', () => {
  it('reads dates, times and spans back from now', () => {
    expect(parseTime('2026-12-12', NOW)).toBe(Date.parse('2026-12-12T00:00:00Z'));
    expect(parseTime('2026-12-12T09:30Z', NOW)).toBe(Date.parse('2026-12-12T09:30:00Z'));
    expect(parseTime('90s', NOW)).toBe(NOW - 90_000);
    expect(parseTime('30m', NOW)).toBe(NOW - 1_800_000);
    expect(parseTime('2h', NOW)).toBe(Date.parse('2026-12-12T10:00:00Z'));
    expect(parseTime('7d', NOW)).toBe(Date.parse('2026-12-05T12:00:00Z'));
  });

  it('refuses what is not a time, including what Date.parse would guess at', () => {
    for (const value of ['yesterday', '2h ago', '12', 'Dec 12 2026', '2026-13-45', '']) {
      expect(() => parseTime(value, NOW)).toThrow(TimeError);
    }
  });
});

describe('formatEntry', () => {
  const base = { seq: 1, time: '2026-12-12T10:31:05.123Z', session: '1a2b3c4d5e6f7a8b' };

  it('shows a call with its decision, what decided it and why', () => {
    expect(
      formatEntry({
        ...base,
        event: 'call',
        server: 'web',
        operation: 'web__post_comment',
        decision: 'refused',
        by: 'session',
        reason: 'this session has read untrusted content',
      }),
    ).toBe(
      '2026-12-12T10:31:05Z  1a2b3c4d  refused    web  web__post_comment by session: ' +
        'this session has read untrusted content',
    );
  });

  it('shows the start and end of a session', () => {
    expect(
      formatEntry({
        ...base,
        event: 'start',
        mode: 'gateway',
        servers: ['issues', 'web'],
        trifecta: 'block',
        version: '0.0.0',
      }),
    ).toBe(
      '2026-12-12T10:31:05Z  1a2b3c4d  start      gateway of issues, web, trifecta block, mcp-moat 0.0.0',
    );
    expect(formatEntry({ ...base, event: 'end' })).toBe('2026-12-12T10:31:05Z  1a2b3c4d  end');
  });

  it('escapes control characters so a name cannot forge lines or drive the terminal', () => {
    const line = formatEntry({
      ...base,
      event: 'call',
      server: 'web',
      operation: 'evil\n2026-12-12T10:31:06Z  1a2b3c4d  forwarded\u001b[2J',
      decision: 'refused',
      by: 'policy',
    });
    expect(line).not.toContain('\n');
    expect(line).not.toContain('\u001b');
    expect(line).toContain('evil\\u000a2026');
    expect(line).toContain('\\u001b[2J');
  });

  it('shows an entry of an unknown or odd shape without failing', () => {
    expect(formatEntry({ ...base, event: 'future', extra: 1 })).toContain('"extra":1');
    expect(() =>
      formatEntry({ event: 'call', server: 7, operation: null, decision: ['x'], time: 3 }),
    ).not.toThrow();
  });
});
