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
      unlisted: 'deny',
      labels: [],
      descriptions: 'trusted',
      tools: {},
      resources: 'deny',
      prompts: 'deny',
      sampling: 'deny',
      pinning: 'block',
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
    expect(selectServer(config, 'withCommand', []).command).toEqual(['srv', '--flag']);
  });

  it('uses the command after "--" when the file has none', () => {
    expect(selectServer(config, 'withoutCommand', ['other']).command).toEqual(['other']);
  });

  it('refuses a command in both places', () => {
    expect(() => selectServer(config, 'withCommand', ['other'])).toThrow(/both|and one after/);
  });

  it('refuses a server with no command anywhere', () => {
    expect(() => selectServer(config, 'withoutCommand', [])).toThrow(/no command/);
  });

  it('refuses an unknown server name, including prototype keys', () => {
    expect(() => selectServer(config, 'nope', [])).toThrow(/withCommand, withoutCommand/);
    expect(() => selectServer(config, 'constructor', ['x'])).toThrow(ConfigError);
  });
});

describe('allServers', () => {
  it('returns every server with its command', () => {
    const config = parseConfig('servers: { a: { command: srv-a }, b: { command: [srv-b, x] } }');
    expect(allServers(config).map(({ name, command }) => [name, command])).toEqual([
      ['a', ['srv-a']],
      ['b', ['srv-b', 'x']],
    ]);
  });

  it('refuses a server without a command, and an empty list', () => {
    expect(() => allServers(parseConfig('servers: { a: {} }'))).toThrow(/"a" has no command/);
    expect(() => allServers(parseConfig('servers: {}'))).toThrow(/no servers/);
  });
});
