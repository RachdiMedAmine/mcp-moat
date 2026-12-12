import { describe, expect, it } from 'vitest';
import { parseCliArgs, UsageError } from '../src/args.js';

describe('parseCliArgs', () => {
  it('takes the server command from after "--"', () => {
    expect(parseCliArgs(['--', 'npx', '-y', 'some-server', '/tmp'])).toEqual({
      kind: 'proxy',
      command: ['npx', '-y', 'some-server', '/tmp'],
    });
  });

  it('passes flags after "--" to the server untouched', () => {
    expect(parseCliArgs(['--', 'server', '--help', '--', 'x'])).toEqual({
      kind: 'proxy',
      command: ['server', '--help', '--', 'x'],
    });
  });

  it('accepts a policy file with or without a command', () => {
    expect(parseCliArgs(['--config', 'moat.yaml', '--server', 'files'])).toEqual({
      kind: 'proxy',
      command: [],
      policy: { configPath: 'moat.yaml', serverName: 'files' },
    });
    expect(parseCliArgs(['-c', 'moat.yaml', '-s', 'files', '--', 'srv'])).toMatchObject({
      command: ['srv'],
    });
  });

  it('runs a gateway with --config alone', () => {
    expect(parseCliArgs(['--config', 'moat.yaml'])).toEqual({
      kind: 'gateway',
      configPath: 'moat.yaml',
    });
  });

  it('serves clients over HTTP with --listen, in every proxy mode', () => {
    expect(parseCliArgs(['--config', 'moat.yaml', '--listen', '127.0.0.1:8931'])).toEqual({
      kind: 'gateway',
      configPath: 'moat.yaml',
      listen: { host: '127.0.0.1', port: 8931 },
    });
    expect(parseCliArgs(['-l', '[::1]:0', '--', 'srv'])).toEqual({
      kind: 'proxy',
      command: ['srv'],
      listen: { host: '::1', port: 0 },
    });
    for (const bad of ['8931', '127.0.0.1', '127.0.0.1:70000', 'host:port', '::1:80']) {
      expect(() => parseCliArgs(['--listen', bad, '--', 'srv'])).toThrow(UsageError);
    }
  });

  it('reads logs from a config or from paths, with filters', () => {
    expect(
      parseCliArgs(['logs', '--config', 'moat.yaml', '--decision', 'refused', '--since', '1d']),
    ).toEqual({
      kind: 'logs',
      configPath: 'moat.yaml',
      paths: [],
      json: false,
      session: undefined,
      server: undefined,
      decision: 'refused',
      event: undefined,
      since: '1d',
      until: undefined,
    });
    expect(parseCliArgs(['logs', 'a.audit', 'b.jsonl', '--json'])).toMatchObject({
      paths: ['a.audit', 'b.jsonl'],
      json: true,
    });
    expect(() => parseCliArgs(['logs'])).toThrow(/--config or a log/);
    expect(() => parseCliArgs(['logs', 'x', '--tail'])).toThrow(UsageError);
  });

  it('pins tools from a config, optionally for one server or as a check', () => {
    expect(parseCliArgs(['pin', '--config', 'moat.yaml'])).toEqual({
      kind: 'pin',
      configPath: 'moat.yaml',
      serverName: undefined,
      check: false,
    });
    expect(parseCliArgs(['pin', '-c', 'moat.yaml', '-s', 'web', '--check'])).toMatchObject({
      serverName: 'web',
      check: true,
    });
    expect(() => parseCliArgs(['pin'])).toThrow(/pin needs --config/);
  });

  it('runs the benchmark, with JSON output on request', () => {
    expect(parseCliArgs(['bench'])).toEqual({ kind: 'bench', json: false });
    expect(parseCliArgs(['bench', '--json'])).toEqual({ kind: 'bench', json: true });
    expect(() => parseCliArgs(['bench', '--config', 'moat.yaml'])).toThrow(UsageError);
  });

  it('refuses --server without --config, and a gateway with a command', () => {
    expect(() => parseCliArgs(['--server', 'files', '--', 'srv'])).toThrow(UsageError);
    expect(() => parseCliArgs(['--config', 'moat.yaml', '--', 'srv'])).toThrow(/needs --server/);
  });

  it('recognises --help and --version', () => {
    expect(parseCliArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseCliArgs(['-v'])).toEqual({ kind: 'version' });
  });

  it('rejects a missing server command', () => {
    expect(() => parseCliArgs([])).toThrow(UsageError);
    expect(() => parseCliArgs(['--'])).toThrow(UsageError);
  });

  it('rejects unknown options and stray positionals', () => {
    expect(() => parseCliArgs(['--nope', '--', 'server'])).toThrow(UsageError);
    expect(() => parseCliArgs(['server'])).toThrow(UsageError);
  });
});
