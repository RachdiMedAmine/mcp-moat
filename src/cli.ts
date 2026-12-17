#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseCliArgs, USAGE, UsageError, type CliCommand, type ListenAddress } from './args.js';
import { runAuditCommand } from './audit-command.js';
import { keyFileFor, loadOrCreateKey, type SigningKey } from './audit-key.js';
import { auditDirFor, AuditLog, noAudit, type Audit } from './audit.js';
import { runBench } from './bench/index.js';
import {
  allServers,
  ConfigError,
  loadConfig,
  selectServer,
  type Config,
  type Target,
} from './config.js';
import { enforcer } from './enforce.js';
import { runGateway } from './gateway.js';
import { runInitCommand } from './init-command.js';
import { SourceLabels } from './sources.js';

/** Which sources are public, learned once for every session of this process (ADR 0033). */
const SOURCES = new SourceLabels();
import { runLogsCommand } from './logs-command.js';
import { listen, MIN_TOKEN_LENGTH, type SessionRunner } from './listen.js';
import { runPinCommand } from './pin-command.js';
import { PinError, PinGate, PinStore, pinsFileFor } from './pins.js';
import { compilePolicy } from './policy.js';
import type { InterceptorFactory } from './proxy.js';
import { Redactor } from './redactor.js';
import { compileScanner } from './secrets.js';
import { Guard, type SecretRule } from './session.js';
import { runRelay, ServerStartError } from './relay.js';
import { clientTransport, TOKEN_VARIABLE } from './stdio.js';
import { describeTarget, openTarget } from './targets.js';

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
      return runGatewayCommand(cli);
    case 'init':
      return runInitCommand(cli);
    case 'bench':
      return runBench({ json: cli.json });
    case 'pin':
      return runPinCommand({ ...cli, log, version: version() });
    case 'audit':
      return runAuditCommand(cli.paths, cli.key);
    case 'logs':
      return runLogsCommand(cli);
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
  const key = signingKeyFor(configPath, config.audit.key);
  let audit;
  try {
    audit = AuditLog.open(auditDirFor(configPath, config.audit.dir), {
      fullArguments: config.audit.arguments === 'full',
      log,
      ...(key ? { key } : {}),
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

/** The key that signs the audit logs, created beside the config the first time. */
function signingKeyFor(configPath: string, configured: string | undefined): SigningKey | undefined {
  if (configured === 'off') return undefined;
  const file = keyFileFor(configPath, configured);
  let loaded;
  try {
    loaded = loadOrCreateKey(file);
  } catch (error) {
    throw new ConfigError(`cannot use the audit signing key ${file}: ${(error as Error).message}`);
  }
  if (loaded.created) {
    log(
      `created the audit signing key ${file}. Its fingerprint is ${loaded.key.fingerprint}; ` +
        'keep it somewhere the logs are not, and check them with mcp-moat audit --key',
    );
  }
  return loaded.key;
}

/**
 * Runs sessions until the client goes away: one session on stdin and stdout, or one per HTTP
 * client with --listen until mcp-moat is stopped.
 */
async function serve(session: SessionRunner, address: ListenAddress | undefined): Promise<number> {
  if (address === undefined) {
    await session(clientTransport(), () => undefined);
    return 0;
  }
  const token = process.env[TOKEN_VARIABLE];
  if (token === undefined || token.length < MIN_TOKEN_LENGTH) {
    log(
      `--listen needs a token of at least ${String(MIN_TOKEN_LENGTH)} characters in ${TOKEN_VARIABLE}`,
    );
    return 2;
  }
  let listener;
  try {
    listener = await listen({ ...address, token, session, log });
  } catch (error) {
    log((error as Error).message);
    return 2;
  }
  log(`listening on ${listener.url}`);
  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  await listener.close();
  return 0;
}

/** What a session needs to check secrets: the rule for egress arguments, and a redactor. */
function secretChecks(config: Config, exempt: string[], audit: Audit) {
  const scanner = compileScanner(config.redaction);
  const rule: SecretRule = { mode: config.redaction.arguments, scanner, exempt: new Set(exempt) };
  return { rule, redactor: new Redactor(config.redaction.results, scanner, audit, log) };
}

const exemptFrom = (servers: { name: string; server: { redaction: string } }[]) =>
  servers.filter(({ server }) => server.redaction === 'off').map(({ name }) => name);

async function runGatewayCommand(cli: Extract<CliCommand, { kind: 'gateway' }>): Promise<number> {
  const { configPath } = cli;
  let config;
  let servers;
  try {
    config = await loadConfig(configPath);
    servers = allServers(config);
    // Read once up front, so a broken pins file stops mcp-moat before any client connects.
    await PinStore.load(pinsFileFor(configPath, config.pins));
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
    log(error.message);
    return 2;
  }
  const session: SessionRunner = async (upstream, ready) => {
    // Loaded per session, so tools pinned with "mcp-moat pin" while listening count from the
    // next session on.
    const store = await PinStore.load(pinsFileFor(configPath, config.pins));
    const audit = openAudit(
      configPath,
      config,
      'gateway',
      servers.map(({ name }) => name),
    );
    const secrets = secretChecks(config, exemptFrom(servers), audit);
    try {
      await runGateway({
        servers: servers.map(({ name, server, target }) => ({
          name,
          policy: compilePolicy(server),
          connect: () => openTarget(target),
        })),
        guard: new Guard(config.session.trifecta, log, audit, secrets.rule),
        redactor: secrets.redactor,
        pins: new PinGate(store, log, audit),
        audit,
        log,
        version: version(),
        upstream,
        ready,
        // Over HTTP, mcp-moat's sessions are 2025-era ones; 2026-07-28 has none (ADR 0015).
        eras: cli.listen === undefined ? 'both' : 'legacy',
        sources: SOURCES,
      });
    } finally {
      audit.close();
    }
  };
  try {
    return await serve(session, cli.listen);
  } catch (error) {
    if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
    log(error.message);
    return 2;
  }
}

async function runProxyCommand(cli: Extract<CliCommand, { kind: 'proxy' }>): Promise<number> {
  let target: Target = { kind: 'stdio', command: cli.command };
  let interceptor: (() => Promise<{ factory: InterceptorFactory; audit: Audit }>) | undefined;
  if (cli.policy) {
    const { configPath, serverName } = cli.policy;
    try {
      const config = await loadConfig(configPath);
      const selected = selectServer(config, serverName, cli.command);
      target = selected.target;
      await PinStore.load(pinsFileFor(configPath, config.pins));
      interceptor = async () => {
        const store = await PinStore.load(pinsFileFor(configPath, config.pins));
        const audit = openAudit(configPath, config, 'proxy', [serverName]);
        const secrets = secretChecks(
          config,
          exemptFrom([{ name: serverName, server: selected.server }]),
          audit,
        );
        const factory = enforcer({
          server: serverName,
          policy: compilePolicy(selected.server),
          guard: new Guard(config.session.trifecta, log, audit, secrets.rule),
          redactor: secrets.redactor,
          pins: new PinGate(store, log, audit),
          audit,
          log,
          sources: SOURCES,
        });
        return { factory, audit };
      };
    } catch (error) {
      if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
      log(error.message);
      return 2;
    }
  }

  const session: SessionRunner = async (upstream, ready) => {
    const enforced = await interceptor?.();
    const audit = enforced?.audit ?? noAudit;
    try {
      await runRelay({ upstream, target, interceptor: enforced?.factory, log, ready });
    } finally {
      audit.close();
    }
  };
  try {
    return await serve(session, cli.listen);
  } catch (error) {
    if (error instanceof ServerStartError) {
      log(`could not start ${describeTarget(target)}: ${error.message}`);
      return 1;
    }
    if (!(error instanceof ConfigError || error instanceof PinError)) throw error;
    log(error.message);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
