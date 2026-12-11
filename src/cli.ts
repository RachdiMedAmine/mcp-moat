#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseCliArgs, USAGE, UsageError, type CliCommand } from './args.js';
import { ConfigError, loadConfig, selectServer } from './config.js';
import { enforcer } from './enforce.js';
import { compilePolicy } from './policy.js';
import type { InterceptorFactory } from './proxy.js';
import { Guard } from './session.js';
import { runStdioProxy, ServerStartError } from './stdio.js';

const log = (line: string) => {
  process.stderr.write(`mcp-moat: ${line}\n`);
};

async function main(argv: string[]): Promise<number> {
  let cli;
  try {
    cli = parseCliArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`mcp-moat: ${error.message}\n\n${USAGE}\n`);
      return 2;
    }
    throw error;
  }

  switch (cli.kind) {
    case 'help':
      process.stdout.write(`${USAGE}\n`);
      return 0;
    case 'version': {
      const pkg = createRequire(import.meta.url)('../package.json') as { version: string };
      process.stdout.write(`${pkg.version}\n`);
      return 0;
    }
    case 'proxy':
      return runProxyCommand(cli);
  }
}

async function runProxyCommand(cli: Extract<CliCommand, { kind: 'proxy' }>): Promise<number> {
  let command = cli.command;
  let interceptor: InterceptorFactory | undefined;
  if (cli.policy) {
    try {
      const config = await loadConfig(cli.policy.configPath);
      const selected = selectServer(config, cli.policy.serverName, cli.command);
      command = selected.command;
      interceptor = enforcer({
        policy: compilePolicy(selected.server),
        guard: new Guard(config.session.trifecta, log),
        log,
      });
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      log(error.message);
      return 2;
    }
  }

  const [executable, ...args] = command;
  if (executable === undefined) throw new Error('no server command after argument checks');
  try {
    await runStdioProxy({ command: executable, args, interceptor, log });
  } catch (error) {
    if (!(error instanceof ServerStartError)) throw error;
    log(`could not start ${executable}: ${error.message}`);
    return 1;
  }
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
