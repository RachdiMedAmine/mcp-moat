import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig, selectServer } from '../src/config.js';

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

  it('defaults to no command and no tools', () => {
    expect(parseConfig('servers: { bare: {} }').servers.bare).toEqual({
      unlisted: 'deny',
      tools: {},
    });
  });

  it.each([
    ['an unknown top-level key', 'servers: {}\nsesion: {}'],
    ['an unknown server key', 'servers: { a: { tool: {} } }'],
    ['an unknown label', 'servers: { a: { tools: { t: { labels: [secret] } } } }'],
    ['a misspelt rule', 'servers: { a: { tools: { t: denied } } }'],
    ['an empty pattern list', 'servers: { a: { tools: { t: { args: { p: [] } } } } }'],
    ['a missing servers key', 'other: 1'],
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
