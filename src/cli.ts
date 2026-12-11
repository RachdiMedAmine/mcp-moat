#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseCliArgs, USAGE, UsageError, type CliCommand } from './args.js';
import { runAuditCommand } from './audit-command.js';
import { auditDirFor, AuditLog, noAudit, type Audit } from './audit.js';
import { runBench } from './bench/index.js';
import { allServers, ConfigError, loadConfig, selectServer, type Config } from './config.js';
import { enforcer } from './enforce.js';
import { runGateway } from './gateway.js';
import { runPinCommand } from './pin-command.js';
import { PinError, PinGate, PinStore, pinsFileFor } from './pins.js';
import { compilePolicy } from './policy.js';
import type { InterceptorFactory } from './proxy.js';
import { Guard } from './session.js';
import { clientTransport, runStdioProxy, serverTransport, ServerStartError } from './stdio.js';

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
    case 'version':
      process.stdout.write(`${version()}\n`);
      return 0;
    case 'proxy':
      return runProxyCommand(cli);
    case 'gateway':
      return runGatewayCommand(cli.configPath);
    case 'bench':
      return runBench({ json: cli.json });
    case 'pin':
      return runPinCommand({ ...cli, log, version: version() });
    case 'audit':
      return runAuditCommand(cli.paths);
  }
}

function version(): string {
  return (createRequire(import.meta.url)('../package.json') as { version: string }).version;
}

/** Opens this session's audit log, last, so that a config error leaves no empty log behind. */
function openAudit(
  configPath: string,
  config: Config,
  mode: 'gateway' | 'proxy',
  servers: string[],
): Audit {
  if (config.audit === 'off') return noAudit;
  let audit;
  try {
    audit = AuditLog.open(auditDirFor(configPath, config.audit.dir), {
      fullArguments: config.audit.arguments === 'full',
      log,
    });
  } catch (error) {
    throw new ConfigError(`cannot create the audit log: ${(error as Error).message}`);
  }
  audit.record({
    event: 'start',
    mode,
    servers,
    version: version(),
    trifecta: config.session.trifecta,
  });
  return audit;
}

async function runGatewayCommand(configPath: string): Promise<number> {
  let config;
  let servers;
  let store;
  let audit;
  try {
    config = await loadConfig(configPath);
    servers = allServers(config);
    store = await PinStore.load(pinsFileFor(configPath, config.pins));
    audit = openAudit(
      configPath,
      config,
      'gateway',
      servers.map(({ name }) => name),
    );
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
    log(error.message);
    return 2;
  }
  try {
    await runGateway({
      servers: servers.map(({ name, server, command: [executable = '', ...args] }) => ({
        name,
        policy: compilePolicy(server),
        connect: () => serverTransport(executable, args),
      })),
      guard: new Guard(config.session.trifecta, log, audit),
      pins: new PinGate(store, log, audit),
      audit,
      log,
      version: version(),
      upstream: clientTransport(),
    });
  } finally {
    audit.close();
  }
  return 0;
}

async function runProxyCommand(cli: Extract<CliCommand, { kind: 'proxy' }>): Promise<number> {
  let command = cli.command;
  let interceptor: InterceptorFactory | undefined;
  let audit = noAudit;
  if (cli.policy) {
    try {
      const config = await loadConfig(cli.policy.configPath);
      const selected = selectServer(config, cli.policy.serverName, cli.command);
      command = selected.command;
      const { configPath, serverName } = cli.policy;
      const store = await PinStore.load(pinsFileFor(configPath, config.pins));
      audit = openAudit(configPath, config, 'proxy', [serverName]);
      interceptor = enforcer({
        server: serverName,
        policy: compilePolicy(selected.server),
        guard: new Guard(config.session.trifecta, log, audit),
        pins: new PinGate(store, log, audit),
        audit,
        log,
      });
    } catch (error) {
      if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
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
  } finally {
    audit.close();
  }
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
