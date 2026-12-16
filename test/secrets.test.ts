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
  'pgp-private-key': [
    '-----BEGIN PGP PRIVATE KEY BLOCK-----',
    fill(64),
    '-----END PGP PRIVATE KEY BLOCK-----',
  ].join('\n'),
  'age-secret-key': `AGE-SECRET-KEY-1${fill(58, 'QPZRY9')}`,
  'azure-storage-key': `DefaultEndpointsProtocol=https;AccountKey=${fill(86, 'x9/+')}==`,
  'google-oauth-secret': `GOCSPX-${fill(28)}`,
  'google-oauth-token': `ya29.${fill(40, 'aB3_')}`,
  'digitalocean-token': `dop_v1_${fill(64, 'a3f9')}`,
  'heroku-key': `HRKU-${fill(60)}`,
  'databricks-token': `dapi${fill(32, 'a3f9')}`,
  'npm-token': `npm_${fill(36)}`,
  'pypi-token': `pypi-AgEIcHlwaS5vcmc${fill(60)}`,
  'docker-hub-token': `dckr_pat_${fill(27)}`,
  'vault-token': `hvs.${fill(95)}`,
  'terraform-token': `${fill(14)}.atlasv1.${fill(70)}`,
  'doppler-token': `dp.pt.${fill(43)}`,
  'slack-webhook': `https://hooks.slack.com/services/T${fill(10, 'A7')}/B${fill(10, 'C8')}/${fill(24)}`,
  'discord-webhook': `https://discord.com/api/webhooks/123456789012345678/${fill(68)}`,
  'telegram-bot-token': `123456789:AA${fill(33)}`,
  'atlassian-token': `ATATT3${fill(180)}`,
  'linear-key': `lin_api_${fill(40)}`,
  'notion-token': `ntn_${fill(46)}`,
  'figma-token': `figd_${fill(40)}`,
  'postman-key': `PMAK-${fill(24, 'a3f9')}-${fill(34, 'a3f9')}`,
  'stripe-webhook-secret': `whsec_${fill(32)}`,
  'square-token': `sq0atp-${fill(22)}`,
  'shopify-token': `shpat_${fill(32, 'a3f9')}`,
  'sendgrid-key': `SG.${fill(22)}.${fill(43)}`,
  'mailgun-key': `key-${fill(32, 'a3f9')}`,
  'mailchimp-key': `${fill(32, 'a3f9')}-us14`,
  'grafana-token': `glsa_${fill(32)}_${fill(8, 'a3f9')}`,
  'sentry-token': `sntrys_${fill(60)}`,
  'new-relic-key': `NRAK-${fill(27, 'Q7')}`,
  'supabase-key': `sbp_${fill(40, 'a3f9')}`,
  'openrouter-key': `sk-or-v1-${fill(64, 'a3f9')}`,
  'huggingface-token': `hf_${fill(34)}`,
  'groq-key': `gsk_${fill(52)}`,
  'xai-key': `xai-${fill(80)}`,
  'replicate-token': `r8_${fill(37)}`,
  'perplexity-key': `pplx-${fill(48)}`,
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
      'a key-value store, hf_hub_download, secret_santa, glsa_ alone, r8_ and npm_ prefixes',
      'https://hooks.slack.com/services/ is the webhook host; dp.pt. and SG.a.b are not keys',
      'sk-or-v1-short, 123456789:AAshort, xai-grok, ya29.short, whsec_short, pplx-short',
      'a UUID 123e4567-e89b-12d3-a456-426614174000 and a commit 1a2b3c4d5e6f7a8b9c0d',
      '-----BEGIN PGP PUBLIC KEY BLOCK----- is public too',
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
