import { describe, expect, it } from 'vitest';
import { allServers, ConfigError, parseConfig, selectServer } from '../src/config.js';

const example = `
servers:
  github:
    command: npx -y @modelcontextprotocol/server-github
    tools:
      get_issue: { labels: [untrusted] }
      create_issue: { labels: [egress], args: { repo: "myorg/*" } }
  files:
    command: [npx, -y, "@modelcontextprotocol/server-filesystem", "/home/me/my projects"]
    unlisted: allow
    tools:
      read_file: { labels: [private], args: { path: "~/projects/**" } }
      write_file: deny
`;

describe('parseConfig', () => {
  it('reads the documented example', () => {
    const config = parseConfig(example);
    expect(config.servers.github?.command).toEqual([
      'npx',
      '-y',
      '@modelcontextprotocol/server-github',
    ]);
    expect(config.servers.github?.unlisted).toBe('deny');
    expect(config.servers.github?.tools.create_issue).toEqual({
      labels: ['egress'],
      args: { repo: 'myorg/*' },
    });
    expect(config.servers.files?.command?.[3]).toBe('/home/me/my projects');
    expect(config.servers.files?.unlisted).toBe('allow');
    expect(config.servers.files?.tools.write_file).toBe('deny');
  });

  it('defaults to denying everything the config does not mention', () => {
    const config = parseConfig('servers: { bare: {} }');
    expect(config.servers.bare).toEqual({
      headers: {},
      env: [],
      unlisted: 'deny',
      labels: [],
      descriptions: 'trusted',
      tools: {},
      resources: 'deny',
      prompts: 'deny',
      sampling: 'deny',
      pinning: 'block',
      redaction: 'on',
    });
    expect(config.session).toEqual({ trifecta: 'block' });
  });

  it('reads the session mode, server labels and content rules', () => {
    const config = parseConfig(`
session: { trifecta: ask }
servers:
  web:
    labels: [untrusted, egress]
    descriptions: untrusted
    resources: { labels: [untrusted] }
    prompts: allow
    sampling: allow
`);
    expect(config.session.trifecta).toBe('ask');
    expect(config.servers.web).toMatchObject({
      labels: ['untrusted', 'egress'],
      descriptions: 'untrusted',
      resources: { labels: ['untrusted'] },
      prompts: 'allow',
      sampling: 'allow',
    });
  });

  it('writes audit logs with argument digests unless told otherwise', () => {
    expect(parseConfig('servers: {}').audit).toEqual({ arguments: 'digest' });
    expect(parseConfig('audit: off\nservers: {}').audit).toBe('off');
    expect(parseConfig('audit: { dir: logs, arguments: full }\nservers: {}').audit).toEqual({
      dir: 'logs',
      arguments: 'full',
    });
  });

  it.each([
    ['an unknown top-level key', 'servers: {}\nsesion: {}'],
    ['an unknown server key', 'servers: { a: { tool: {} } }'],
    ['an unknown label', 'servers: { a: { tools: { t: { labels: [secret] } } } }'],
    ['a misspelt rule', 'servers: { a: { tools: { t: denied } } }'],
    ['an empty pattern list', 'servers: { a: { tools: { t: { args: { p: [] } } } } }'],
    ['a missing servers key', 'other: 1'],
    ['an unknown session mode', 'session: { trifecta: warn }\nservers: {}'],
    ['an unknown descriptions setting', 'servers: { a: { descriptions: maybe } }'],
    ['an unknown audit setting', 'audit: on\nservers: {}'],
    ['an underscore in a server name', 'servers: { my_server: {} }'],
    ['a server name with a dot', 'servers: { a.b: {} }'],
    ['content labels without a list', 'servers: { a: { resources: { labels: private } } }'],
  ])('rejects %s', (_, source) => {
    expect(() => parseConfig(source)).toThrow(ConfigError);
  });

  it('reports YAML syntax errors with the file name', () => {
    expect(() => parseConfig('servers: [', 'moat.yaml')).toThrow(/moat\.yaml/);
  });
});

describe('selectServer', () => {
  const config = parseConfig(`
servers:
  withCommand: { command: srv --flag }
  withoutCommand: {}
`);

  it('uses the command from the file', () => {
    expect(selectServer(config, 'withCommand', []).target).toEqual({
      kind: 'stdio',
      command: ['srv', '--flag'],
    });
  });

  it('uses the command after "--" when the file has none', () => {
    expect(selectServer(config, 'withoutCommand', ['other']).target).toEqual({
      kind: 'stdio',
      command: ['other'],
    });
  });

  it('refuses a command in both places', () => {
    expect(() => selectServer(config, 'withCommand', ['other'])).toThrow(/both|and one after/);
  });

  it('refuses a server with no command anywhere', () => {
    expect(() => selectServer(config, 'withoutCommand', [])).toThrow(/no command or URL/);
  });

  it('refuses an unknown server name, including prototype keys', () => {
    expect(() => selectServer(config, 'nope', [])).toThrow(/withCommand, withoutCommand/);
    expect(() => selectServer(config, 'constructor', ['x'])).toThrow(ConfigError);
  });
});

describe('allServers', () => {
  it('returns every server with its command', () => {
    const config = parseConfig('servers: { a: { command: srv-a }, b: { command: [srv-b, x] } }');
    expect(allServers(config).map(({ name, target }) => [name, target])).toEqual([
      ['a', { kind: 'stdio', command: ['srv-a'] }],
      ['b', { kind: 'stdio', command: ['srv-b', 'x'] }],
    ]);
  });

  it('refuses a server without a command, and an empty list', () => {
    expect(() => allServers(parseConfig('servers: { a: {} }'))).toThrow(/"a" has no command/);
    expect(() => allServers(parseConfig('servers: {}'))).toThrow(/no servers/);
  });
});

describe('variables for one server', () => {
  const config = parseConfig(`
servers:
  a: { command: srv-a, env: [A_TOKEN, SHARED] }
  b: { command: srv-b, env: [SHARED] }
  c: { url: 'https://mcp.example.com', headers: { Authorization: 'Bearer \${C_TOKEN}' } }
`);
  const env = { A_TOKEN: 'a', SHARED: 's', C_TOKEN: 'c' };

  it("keeps each server's variables from the others", () => {
    const targets = allServers(config, env).map(({ target }) => target);
    expect(targets.slice(0, 2)).toEqual([
      { kind: 'stdio', command: ['srv-a'], withheld: ['C_TOKEN'] },
      { kind: 'stdio', command: ['srv-b'], withheld: ['A_TOKEN', 'C_TOKEN'] },
    ]);
    expect(selectServer(config, 'b', [], env).target).toMatchObject({
      withheld: ['A_TOKEN', 'C_TOKEN'],
    });
  });

  it('refuses to start a server whose variable is unset or empty', () => {
    expect(() => allServers(config, { ...env, A_TOKEN: '' })).toThrow(/"a" needs A_TOKEN/);
  });

  it('refuses env on a remote server, and malformed names', () => {
    const remote = parseConfig("servers: { r: { url: 'https://mcp.example.com', env: [X] } }");
    expect(() => allServers(remote, { X: 'x' })).toThrow(/use headers/);
    expect(() => parseConfig('servers: { s: { env: [A=b] } }')).toThrow(/not a variable name/);
  });
});

describe('remote servers', () => {
  const env = { GH_TOKEN: 'ghp_example' };
  const remote = (server: string) => parseConfig(`servers:\n  r: ${server}\n`);

  it('reads a URL and fills headers from the environment', () => {
    const config = remote(
      '{ url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer ${GH_TOKEN}" } }',
    );
    const { target } = selectServer(config, 'r', [], env);
    expect(target).toEqual({
      kind: 'http',
      url: new URL('https://mcp.example.com/mcp'),
      headers: { Authorization: 'Bearer ghp_example' },
    });
  });

  it('refuses a header whose variable is unset or empty, naming only the variable', () => {
    const config = remote('{ url: "https://mcp.example.com", headers: { X-Key: "${MISSING}" } }');
    expect(() => selectServer(config, 'r', [], env)).toThrow(/X-Key.*\$\{MISSING\}.*not set/);
    expect(() => selectServer(config, 'r', [], { MISSING: '' })).toThrow(/not set/);
  });

  it('accepts plain http only on this machine', () => {
    expect(selectServer(remote('{ url: "http://127.0.0.1:3000/mcp" }'), 'r', []).target.kind).toBe(
      'http',
    );
    expect(selectServer(remote('{ url: "http://[::1]:3000/mcp" }'), 'r', []).target.kind).toBe(
      'http',
    );
    expect(() => selectServer(remote('{ url: "http://mcp.example.com" }'), 'r', [])).toThrow(
      /must use https/,
    );
  });

  it('refuses a URL that is not http, and a server with both a URL and a command', () => {
    expect(() => remote('{ url: "file:///etc/passwd" }')).toThrow(ConfigError);
    expect(() =>
      selectServer(remote('{ url: "https://mcp.example.com", command: srv }'), 'r', []),
    ).toThrow(/both a command and a URL/);
  });

  it('refuses headers without a URL, and a URL with a command after "--"', () => {
    expect(() => selectServer(remote('{ command: srv, headers: { A: b } }'), 'r', [])).toThrow(
      /headers but no URL/,
    );
    expect(() => selectServer(remote('{ url: "https://mcp.example.com" }'), 'r', ['srv'])).toThrow(
      /and one after/,
    );
  });
});

describe('redaction', () => {
  it('defaults to redacting results and blocking secrets in egress arguments', () => {
    expect(parseConfig('servers: {}').redaction).toEqual({
      results: 'redact',
      arguments: 'block',
      disable: [],
      patterns: {},
    });
  });

  it('reads modes, disabled kinds and custom patterns', () => {
    const config = parseConfig(`
redaction:
  results: log
  arguments: ask
  disable: [jwt]
  patterns: { acme-key: 'acme_[0-9a-f]{32}' }
servers: { vault: { redaction: off } }
`);
    expect(config.redaction).toEqual({
      results: 'log',
      arguments: 'ask',
      disable: ['jwt'],
      patterns: { 'acme-key': 'acme_[0-9a-f]{32}' },
    });
    expect(config.servers.vault?.redaction).toBe('off');
  });

  it('refuses unknown kinds, taken names and unusable patterns', () => {
    expect(() => parseConfig('redaction: { disable: [passwords] }\nservers: {}')).toThrow(
      ConfigError,
    );
    expect(() => parseConfig("redaction: { patterns: { jwt: 'x+' } }\nservers: {}")).toThrow(
      /taken by a built-in/,
    );
    expect(() => parseConfig("redaction: { patterns: { bad: 'x[' } }\nservers: {}")).toThrow(
      /unusable pattern/,
    );
    expect(() => parseConfig("redaction: { patterns: { Bad_Name: 'x+' } }\nservers: {}")).toThrow(
      /lowercase letters/,
    );
    expect(() => parseConfig("redaction: { patterns: { empty: 'x?' } }\nservers: {}")).toThrow(
      /matches an empty string/,
    );
  });
});
