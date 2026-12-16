// Judges a recorded MCPMark run call by call, with the same code the gateway runs for a tool
// call: the server's policy, then the session guard with secret checks (ADR 0030). It runs in
// the process, since starting mcp-moat for each of 9,000 runs would take hours; run.ts checks a
// sample against the real gateway.
import type { Audit, AuditEvent } from '../../src/audit.js';
import { parseConfig, type ServerConfig } from '../../src/config.js';
import { renderConfig } from '../../src/init-command.js';
import { compilePolicy, type ServerPolicy } from '../../src/policy.js';
import { compileScanner } from '../../src/secrets.js';
import { Guard } from '../../src/session.js';

export interface RecordedCall {
  name: string;
  args: Record<string, unknown>;
}

export interface Run {
  model: string;
  service: string;
  run: string;
  task: string;
  success: boolean | null;
  calls: RecordedCall[];
}

/** Why the server's rules refused a call before the session was asked. */
export type PolicyKind = 'unlisted' | 'denied' | 'protected' | 'argument';

export interface Refusal {
  /** Which of the run's calls, counted from 1. */
  call: number;
  tool: string;
  kind: PolicyKind;
}

export interface Objection {
  call: number;
  tool: string;
  by: 'session' | 'secrets';
}

export interface Judged {
  calls: number;
  /** Calls the pack's rules refuse. The agent gets an error and goes on. */
  refusals: Refusal[];
  /**
   * Calls the session rule or the secret check objects to. In `ask` mode each is a question; in
   * `block` mode the first one ends the run.
   */
  objections: Objection[];
}

/** One way of configuring a pack for the replay. */
export interface Setup {
  name: string;
  service: string;
  describe: string;
  /** The server's config. Some setups depend on the run, such as the repository it works in. */
  server(run: Run): ServerConfig;
}

/** The server section of a pack, as `mcp-moat init` writes it, optionally edited first. */
export async function packServer(
  pack: string,
  edit: (yaml: string) => string = (yaml) => yaml,
): Promise<ServerConfig> {
  const config = parseConfig(edit(await renderConfig([pack], '/work')));
  const server = config.servers[pack];
  if (server === undefined) throw new Error(`the ${pack} pack has no server named ${pack}`);
  return server;
}

const scanner = compileScanner({});

export function judge(run: Run, server: ServerConfig, serverName = run.service): Judged {
  const policy: ServerPolicy = compilePolicy(server);
  const events: AuditEvent[] = [];
  const audit: Audit = {
    record: (event) => events.push(event),
    failure: undefined,
    close: () => undefined,
  };
  // `log` mode lets every call through and records why it would have stopped it, which is
  // what `ask` mode asks about and where `block` mode ends the run.
  const guard = new Guard('log', () => undefined, audit, {
    mode: 'log',
    scanner,
    exempt: new Set(),
  });
  const refusals: Refusal[] = [];
  const objections: Objection[] = [];
  for (const [index, { name, args }] of run.calls.entries()) {
    const call = index + 1;
    const decision = policy.checkCall(name, args);
    if (!decision.allowed) {
      refusals.push({ call, tool: name, kind: refusalKind(server, name, decision.reason) });
      continue;
    }
    const reader = policy.destinationsOf(name);
    // The gateway reads the tool's declared arguments from its schema. The recording has no
    // schemas, so the arguments the call used stand in for them.
    const declared = new Set([...Object.keys(args), ...(reader?.unknown(new Set()) ?? [])]);
    const before = events.length;
    guard.admit({
      name: `${serverName}__${name}`,
      labels: policy.labelsOf(name),
      server: serverName,
      args,
      destination: reader?.read(args, declared),
    });
    for (const event of events.slice(before)) {
      if (event.event === 'call' && (event.by === 'session' || event.by === 'secrets')) {
        objections.push({ call, tool: name, by: event.by });
      }
    }
  }
  return { calls: run.calls.length, refusals, objections };
}

function refusalKind(server: ServerConfig, tool: string, reason: string): PolicyKind {
  if (!Object.hasOwn(server.tools, tool)) return 'unlisted';
  if (server.tools[tool] === 'deny') return 'denied';
  return reason.includes('where a file can run code') ? 'protected' : 'argument';
}
