import { describe, expect, it } from 'vitest';
import { parseCliArgs, UsageError } from '../src/args.js';

describe('parseCliArgs', () => {
  it('takes the server command from after "--"', () => {
    expect(parseCliArgs(['--', 'npx', '-y', 'some-server', '/tmp'])).toEqual({
      kind: 'proxy',
      command: 'npx',
      args: ['-y', 'some-server', '/tmp'],
    });
  });

  it('passes flags after "--" to the server untouched', () => {
    expect(parseCliArgs(['--', 'server', '--help', '--', 'x'])).toEqual({
      kind: 'proxy',
      command: 'server',
      args: ['--help', '--', 'x'],
    });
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
