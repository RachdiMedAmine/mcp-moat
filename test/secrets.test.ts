import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_KINDS,
  compileScanner,
  describeFindings,
  patternProblem,
} from '../src/secrets.js';

// Built at run time from obvious filler, so no file in the repository holds a string that a
// secret scanner (GitHub's push protection, for one) would take for a real credential.
const fill = (n: number, chars = 'aB3') => chars.repeat(Math.ceil(n / chars.length)).slice(0, n);
const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const SAMPLES: Record<string, string> = {
  'private-key': [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    fill(64),
    '-----END OPENSSH PRIVATE KEY-----',
  ].join('\n'),
  'aws-access-key': `AKIA${fill(16, 'Q7')}`,
  'aws-secret-key': `aws_secret_access_key = ${fill(40, 'x9/+')}`,
  'github-token': `ghp_${fill(36)}`,
  'gitlab-token': `glpat-${fill(20)}`,
  'slack-token': `xoxb-${fill(24, '1a-')}`,
  'stripe-key': `sk_live_${fill(24)}`,
  'google-api-key': `AIza${fill(35)}`,
  'anthropic-key': `sk-ant-api03-${fill(40)}`,
  'openai-key': `sk-proj-${fill(40)}`,
  'url-password': `postgres://app:${fill(16)}@db.internal:5432/main`,
  jwt: `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: '1234567890' })}.${fill(43)}`,
};

describe('compileScanner', () => {
  const scanner = compileScanner({});

  it.each(BUILT_IN_KINDS)('finds and redacts a %s', (kind) => {
    const sample = SAMPLES[kind] ?? '';
    const { value, found } = scanner.redact(`before ${sample} after`);
    expect(found).toEqual(new Map([[kind, 1]]));
    // Some rules redact the value only, not the name or URL around it.
    expect(value).toMatch(/^before .* after$/);
    expect(value).toContain(`[redacted:${kind}]`);
    // A URL's password sits in the middle; every other sample ends with its secret.
    expect(value).not.toContain(kind === 'url-password' ? fill(16) : sample.slice(-12));
  });

  it('leaves ordinary text alone, including near misses', () => {
    const text = [
      'AKIA is a prefix, AKIA123 is too short',
      `ghp_${fill(10)} is too short`,
      'sk-learn and sk-test-0000 are not keys',
      'a task-runner-with-a-very-long-name-that-goes-on-and-on',
      `${fill(40, 'x9/+')} has no aws name beside it`,
      'eyJ alone is not a token; neither is a.b.c',
      '-----BEGIN CERTIFICATE----- is public',
      'https://example.com/a:b@c and mailto:someone@example.com and https://user@host/',
      'a sha256 digest: 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    ].join('\n');
    expect(scanner.redact(text)).toEqual({ value: text, found: new Map() });
  });

  it('walks a whole result, counting each kind, and leaves binary data alone', () => {
    const blob = Buffer.from(SAMPLES['github-token'] ?? '').toString('base64');
    const result = {
      content: [
        { type: 'text', text: `${SAMPLES['github-token'] ?? ''} and ${SAMPLES.jwt ?? ''}` },
        { type: 'image', data: blob, mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'file:///k', blob } },
      ],
      structuredContent: { keys: [SAMPLES['github-token'], SAMPLES['aws-access-key']] },
    };
    const { value, found } = scanner.redact(result);
    expect(describeFindings(found)).toBe('1 aws-access-key, 2 github-token, 1 jwt');
    expect(value).toEqual({
      content: [
        { type: 'text', text: '[redacted:github-token] and [redacted:jwt]' },
        result.content[1],
        result.content[2],
      ],
      structuredContent: { keys: ['[redacted:github-token]', '[redacted:aws-access-key]'] },
    });
    expect(result.content[0]?.text).toContain('ghp_');
  });

  it('redacts secrets used as field names, without losing a field', () => {
    const other = `ghp_${fill(36, 'Zy9')}`;
    const keys = { [SAMPLES['github-token'] ?? '']: 'active', [other]: 'revoked', plain: 1 };
    const { value, found } = scanner.redact({ structuredContent: { keys } });
    expect(found).toEqual(new Map([['github-token', 2]]));
    expect(value).toEqual({
      structuredContent: {
        keys: {
          '[redacted:github-token]': 'active',
          '[redacted:github-token] (2)': 'revoked',
          plain: 1,
        },
      },
    });
  });

  it('skips binary data only where MCP defines it and only when it is base64', () => {
    const aws = SAMPLES['aws-access-key'];
    const github = SAMPLES['github-token'];
    const found = (value: unknown) => describeFindings(scanner.redact(value).found);
    expect(found({ contents: [{ text: 'x', blob: aws }] })).toBe('1 aws-access-key');
    expect(found({ structuredContent: { uri: 'file:///k', blob: aws } })).toBe('1 aws-access-key');
    expect(found({ structuredContent: { type: 'image', data: aws } })).toBe('1 aws-access-key');
    expect(found({ contents: [{ uri: 'file:///k', blob: github }] })).toBe('1 github-token');
    expect(found({ content: [{ type: 'image', data: github }] })).toBe('1 github-token');
  });

  it('finds secrets anywhere in arguments, which have no binary fields', () => {
    const aws = SAMPLES['aws-access-key'] ?? '';
    const one = new Map([['aws-access-key', 1]]);
    expect(scanner.find({ uri: 'file:///k', blob: aws })).toEqual(one);
    expect(scanner.find({ type: 'image', data: aws })).toEqual(one);
    expect(scanner.find({ headers: { [aws]: '' } })).toEqual(one);
  });

  it('redacts a private key cut off before its end line', () => {
    const cut = `-----BEGIN RSA PRIVATE KEY-----\n${fill(64)}`;
    expect(scanner.redact(`key: ${cut}`).value).toBe('key: [redacted:private-key]');
  });

  it('redacts the password of a URL with no user name, and keeps the rest', () => {
    expect(scanner.redact(`redis://:${fill(12)}@cache:6379`).value).toBe(
      'redis://:[redacted:url-password]@cache:6379',
    );
  });

  it('takes the shared prefix of Anthropic and OpenAI keys as Anthropic', () => {
    expect(scanner.find(SAMPLES['anthropic-key'])).toEqual(new Map([['anthropic-key', 1]]));
  });

  it('turns built-in kinds off and adds custom ones', () => {
    const custom = compileScanner({
      disable: ['jwt'],
      patterns: { 'acme-key': 'acme_[0-9a-f]{8}' },
    });
    expect(custom.find(SAMPLES.jwt)).toEqual(new Map());
    expect(custom.redact('use acme_0badc0de now').value).toBe('use [redacted:acme-key] now');
  });
});

describe('patternProblem', () => {
  it('accepts a working pattern and refuses broken or empty-matching ones', () => {
    expect(patternProblem('acme_[0-9a-f]{8}')).toBeUndefined();
    expect(patternProblem('acme_[')).toMatch(/Invalid|Unterminated/);
    expect(patternProblem('x*')).toBe('it matches an empty string');
  });
});
