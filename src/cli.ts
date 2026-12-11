#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseCliArgs, USAGE, UsageError } from './args.js';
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
      try {
        await runStdioProxy({ command: cli.command, args: cli.args, log });
      } catch (error) {
        if (!(error instanceof ServerStartError)) throw error;
        log(`could not start ${cli.command}: ${error.message}`);
        return 1;
      }
      return 0;
  }
}

process.exitCode = await main(process.argv.slice(2));
