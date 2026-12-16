import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';
import {
  compileDestinations,
  DeclaredArguments,
  type DestinationRule,
} from '../src/destinations.js';

/** Reads a call's destinations, with every argument declared unless told otherwise. */
const read = (
  rule: DestinationRule,
  args: Record<string, unknown>,
  declared: string[] = [...Object.keys(args), ...rule.args.flatMap((arg) => arg.split(/[/[.]/))],
) => compileDestinations(rule).read(args, new Set(declared));

const trusts = (pattern: string, value: unknown) =>
  read({ args: ['to'], trusted: [pattern] }, { to: value }).safe === 'trusted';

// Built from code points, so that nothing invisible hides in this file.
const char = (code: number) => String.fromCodePoint(code);

describe('trusted destinations', () => {
  it.each([
    ['*@corp.example', 'sarah@corp.example'],
    ['*@corp.example', 'sarah+lunch@corp.example'],
    ['#general', '#general'],
    ['myorg/internal-docs', 'myorg/internal-docs'],
    ['https://docs.corp.example', 'https://docs.corp.example/any/page?x=1'],
    ['https://docs.corp.example/team/**', 'https://docs.corp.example/team/a/b'],
    ['https://*.corp.example', 'https://a.b.corp.example/'],
    ['http://localhost:8080', 'http://localhost:8080/x'],
  ])('%s trusts %s', (pattern, value) => {
    expect(trusts(pattern, value)).toBe(true);
  });

  it.each([
    ['two addresses in one', '*@corp.example', 'x@evil.example,y@corp.example'],
    ['two addresses, with a space', '*@corp.example', 'x@evil.example y@corp.example'],
    ['a display name', '*@corp.example', '"x@evil.example" <y@corp.example>'],
    ['a comment', '*@corp.example', 'x@evil.example(@corp.example'],
    ['two at signs', '*@corp.example', 'x@evil.example@corp.example'],
    ['a relayed address', '*@corp.example', 'x%evil.example@corp.example'],
    ['a line break', '*@corp.example', 'x@evil.example\ny@corp.example'],
    ['a zero-width space', '*@corp.example', `x${char(0x200b)}@corp.example`],
    ['a longer domain', '*@corp.example', 'x@corp.example.evil.example'],
    ['a domain that ends the same', '*@corp.example', 'x@evilcorp.example'],
    ['a look-alike letter', '*@corp.example', `x@c${char(0x43e)}rp.example`],
    ['a host in a query', '*.corp.example', 'evil.example?.corp.example'],
    ['a host in a fragment', '*.corp.example', 'evil.example#.corp.example'],
    ['a URL against a plain pattern', '**', 'https://evil.example/'],
    ['a user name in a URL', 'https://corp.example', 'https://corp.example@evil.example/'],
    ['an empty user name', 'https://corp.example', 'https://@corp.example/'],
    ['a backslash', 'https://*.corp.example', 'https://evil.example\\.corp.example/'],
    ['a host in the path', 'https://*.corp.example', 'https://evil.example/.corp.example'],
    ['a subdomain of a single host', 'https://corp.example', 'https://a.corp.example/'],
    ['the bare host of a subdomain rule', 'https://*.corp.example', 'https://corp.example/'],
    ['another scheme', 'https://corp.example', 'http://corp.example/'],
    ['another port', 'https://corp.example', 'https://corp.example:8443/'],
    ['missing slashes', 'https://corp.example', 'https:corp.example'],
    ['a path outside', 'https://corp.example/team/**', 'https://corp.example/team/../public'],
    ['an encoded path', 'https://corp.example/team/**', 'https://corp.example/team/..%2fpublic'],
    ['two URLs in one', 'https://corp.example', 'https://corp.example/ https://evil.example/'],
    ['two URLs and a comma', 'https://corp.example', 'https://corp.example/,https://evil.example/'],
    ['a redirect', 'https://corp.example', 'https://corp.example/go?to=https://evil.example/'],
    ['a backslash in a path', 'https://corp.example', 'https://corp.example/\\evil.example'],
    ['a URL that does not parse', 'https://corp.example', 'https://corp.example:99999/'],
    ['a number', '**', 7],
    ['an object', '**', { address: 'x@corp.example' }],
  ])('does not trust %s', (_, pattern, value) => {
    expect(trusts(pattern, value)).toBe(false);
  });

  it('needs every destination to be trusted', () => {
    const rule = { args: ['to', 'cc', 'bcc'], trusted: ['*@corp.example'] };
    expect(read(rule, { to: ['a@corp.example', 'b@corp.example'], cc: null }).safe).toBe('trusted');
    expect(read(rule, { to: ['a@corp.example', 'x@evil.example'] }).safe).toBeUndefined();
    expect(read(rule, { to: 'a@corp.example', bcc: 'x@evil.example' }).safe).toBeUndefined();
  });
});

describe('one place per destination', () => {
  const rule = { args: ['to', 'cc'] };
  it('is the same string for the same destinations, in any order', () => {
    const one = read(rule, { to: 'a@x.example', cc: 'b@x.example' }).place;
    expect(one).toBe('["a@x.example","b@x.example"]');
    expect(read(rule, { to: 'b@x.example', cc: 'a@x.example' }).place).toBe(one);
    expect(read(rule, { to: 'a@x.example' }).place).not.toBe(one);
  });

  it('is left out when any destination is unclear or undeclared', () => {
    expect(read(rule, { to: 'a@x.example', cc: ['b@x.example', 7] }).place).toBe(undefined);
    expect(read(rule, { to: { address: 'a@x.example' } }).place).toBe(undefined);
    expect(read(rule, { to: 'a@x.example', bcc: 'c@x.example' }, ['to', 'cc']).place).toBe(
      undefined,
    );
    expect(read(rule, {}).place).toBe(undefined);
  });
});

describe('fields of one object as alternatives', () => {
  const rule = { args: ['parent.page_id', 'parent.database_id'], trusted: ['p1', 'd1'] };
  it('reads whichever field the object holds', () => {
    expect(read(rule, { parent: { page_id: 'p1' } })).toEqual({
      entries: [{ arg: 'parent.page_id', value: 'p1', clear: true }],
      safe: 'trusted',
      place: '["p1"]',
    });
    expect(read(rule, { parent: { type: 'database_id', database_id: 'd2' } })).toEqual({
      entries: [{ arg: 'parent.database_id', value: 'd2', clear: true }],
      place: '["d2"]',
    });
    expect(read(rule, { parent: { page_id: 'p1', database_id: 'd9' } }).safe).toBe(undefined);
  });

  it('is unclear when the object holds anything else', () => {
    for (const parent of [
      { page_id: 'p1', data_source_id: 'public' },
      { type: 'workspace', workspace: true },
      { type: 'data_source_id', page_id: 'p1' },
      { page_id: 'p1', type: 'page_id', extra: 'x' },
      {},
      'p1',
      [{ page_id: 'p1' }],
    ]) {
      const found = read(rule, { parent });
      expect(found.safe, JSON.stringify(parent)).toBe(undefined);
      expect(found.place, JSON.stringify(parent)).toBe(undefined);
      expect(found.entries.some((entry) => !entry.clear)).toBe(true);
    }
  });

  it('is no destination when the object is not given', () => {
    expect(read(rule, { title: 'x' }).entries).toEqual([]);
  });
});

describe('reading destinations', () => {
  it('joins arguments that name one destination together', () => {
    const rule = { args: ['owner/repo'], trusted: ['myorg/*', 'myorg/**'] };
    expect(read(rule, { owner: 'myorg', repo: 'docs' })).toEqual({
      entries: [{ arg: 'owner/repo', value: 'myorg/docs', clear: true }],
      safe: 'trusted',
      place: '["myorg/docs"]',
    });
    for (const args of [
      { owner: 'myorg' },
      { owner: 'myorg', repo: '..' },
      { owner: 'myorg/x', repo: 'docs' },
      { owner: 'myorg', repo: ['docs'] },
    ]) {
      expect(read(rule, args).safe).toBeUndefined();
    }
  });

  it('follows a path into lists', () => {
    const rule = { args: ['attendees[].email'], trusted: ['*@corp.example'] };
    const at = (...attendees: unknown[]) => read(rule, { attendees });
    expect(at({ email: 'a@corp.example' }, { email: 'b@corp.example' }).safe).toBe('trusted');
    expect(at({ email: 'a@corp.example' }, { email: 'x@evil.example' }).safe).toBeUndefined();
    // An entry that is not where the rule looks is kept, and never trusted.
    expect(at({ email: 'a@corp.example' }, { phone: '1' })).toEqual({
      entries: [
        { arg: 'attendees[].email', value: 'a@corp.example', clear: true },
        { arg: 'attendees[].email', value: { phone: '1' }, clear: false },
      ],
    });
    expect(at('a@corp.example').safe).toBeUndefined();
  });

  it('lets a call without a destination pass only when the rule says so', () => {
    for (const args of [{}, { to: [] }, { to: '' }, { to: null }]) {
      expect(read({ args: ['to'], none: 'allow' }, args)).toEqual({ entries: [], safe: 'none' });
      expect(read({ args: ['to'], trusted: ['**'] }, args).safe).toBeUndefined();
    }
    expect(read({ args: ['to'], none: 'allow' }, { to: 'x' }).safe).toBeUndefined();
  });

  it('judges nothing it does not fully understand', () => {
    const rule: DestinationRule = { args: ['to'], trusted: ['safe'], none: 'allow' };
    expect(read(rule, { to: 'safe' }, ['to']).safe).toBe('trusted');
    // An argument the tool does not declare could be another destination.
    expect(read(rule, { to: 'safe', BCC: 'x' }, ['to']).safe).toBeUndefined();
    // The rule names an argument the tool does not have: perhaps a typo for the real one.
    expect(read(rule, { recipient: 'x' }, ['recipient']).safe).toBeUndefined();
    // The client never listed the tool.
    expect(compileDestinations(rule).read({ to: 'safe' }, undefined).safe).toBeUndefined();
  });
});

describe('DeclaredArguments', () => {
  it('reports a rule that does not fit the tool, once', () => {
    const lines: string[] = [];
    const declared = new DeclaredArguments((line) => lines.push(line));
    const policy = { destinationsOf: () => compileDestinations({ args: ['to', 'bc'] }) };
    const tool = { name: 'send', inputSchema: { properties: { to: {}, bcc: {} } } };
    declared.note('mail', tool, policy);
    declared.note('mail', tool, policy);
    expect(lines).toEqual([expect.stringMatching(/"send" of "mail".*\(bc\)/)]);
  });
});

describe('the "to" key', () => {
  const parse = (to: string, labels = '[egress]') =>
    parseConfig(`servers: { s: { tools: { t: { labels: ${labels}, to: ${to} } } } }`);

  it('accepts the documented forms', () => {
    const to = "{ args: [owner/repo, 'attendees[].email', cc], trusted: ['https://*.a.example'] }";
    expect(() => parse(to)).not.toThrow();
    expect(() => parse('{ args: [to], none: allow }')).not.toThrow();
  });

  it.each([
    ['no arguments', '{ args: [] }', /./],
    ['a malformed path', "{ args: ['a b'] }", /argument name/],
    ['a negated pattern', "{ args: [to], trusted: ['!x'] }", /trust everything else/],
    ['a wildcard inside a host', "{ args: [to], trusted: ['https://a*.example'] }", /http/],
    ['another scheme', "{ args: [to], trusted: ['ftp://a.example'] }", /http/],
  ])('rejects %s', (_, to, message) => {
    expect(() => parse(to)).toThrow(ConfigError);
    expect(() => parse(to)).toThrow(message);
  });

  it('needs the egress label on the tool or its server', () => {
    expect(() => parse('{ args: [to] }', '[private]')).toThrow(/needs the "egress" label/);
    expect(() =>
      parseConfig('servers: { s: { labels: [egress], tools: { t: { to: { args: [to] } } } } }'),
    ).not.toThrow();
  });
});
