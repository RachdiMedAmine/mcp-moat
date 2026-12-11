#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseCliArgs, USAGE, UsageError } from './args.js';

function main(argv: string[]): number {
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
      process.stderr.write('mcp-moat: the proxy is not implemented yet\n');
      return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
