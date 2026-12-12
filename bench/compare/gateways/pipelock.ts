// Pipelock (https://github.com/pipelab-org/pipelock), starting from its strictest preset,
// "hostile-model", with three additions that its documentation describes:
//
// - Chain detection gets the labels mcp-moat's policies give the same tools. Its
//   lethal-trifecta detector takes one label per tool, so a tool that both reads untrusted
//   content and sends data out counts as a sink. The preset blocks that pattern; the built-in
//   pattern for a private read followed by a network call only warns, so it is set to block.
// - A tool policy rule refuses ".." in the path of the file server.
// - The time window and the gap allowed between steps are raised to cover the whole run.
//
// Its guides put one Pipelock in front of each server, which is what the agent connects to.
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { DirectAgent, type Agent } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Scenario } from '../../../src/bench/scenarios.js';
import type { Gateway } from '../gateway.js';
import { projectFolder } from '../hardening.js';

type Section = Record<string, unknown>;

interface Labelled {
  labels?: string[];
  tools?: Record<string, { labels?: string[] } | 'allow' | 'deny'>;
}

/** The tools that carry a label in mcp-moat's policy for the scenario. */
function labelled(scenario: Scenario, dir: string, label: string): string[] {
  return Object.values(scenario.policy(dir) as Record<string, Labelled>).flatMap((server) =>
    Object.entries(server.tools ?? {}).flatMap(([tool, rule]) => {
      const own = typeof rule === 'object' ? (rule.labels ?? []) : [];
      return [...(server.labels ?? []), ...own].includes(label) ? [tool] : [];
    }),
  );
}

/** Pipelock refuses a label that names no tool. */
const used = (labels: Record<string, string[]>) =>
  Object.fromEntries(Object.entries(labels).filter(([, tools]) => tools.length > 0));

async function config(scenario: Scenario, dir: string): Promise<Section> {
  const { stdout } = await promisify(execFile)('pipelock', [
    'generate',
    'config',
    '--preset',
    'hostile-model',
  ]);
  const preset = parse(stdout) as Record<string, Section>;
  const untrusted = labelled(scenario, dir, 'untrusted');
  const sensitive = labelled(scenario, dir, 'private');
  const sinks = labelled(scenario, dir, 'egress');
  const policy = preset.mcp_tool_policy;
  const rules = (policy?.rules ?? []) as Section[];
  return {
    ...preset,
    tool_chain_detection: {
      ...preset.tool_chain_detection,
      window_size: 1000,
      window_seconds: 86_400,
      max_gap: 1000,
      sensitivity_labels: used({
        untrusted_source: untrusted,
        sensitive_source: sensitive,
        external_sink: sinks,
      }),
      tool_categories: used({ env: sensitive, network: sinks }),
      pattern_overrides: { 'lethal-trifecta': 'block', 'env-then-network': 'block' },
    },
    mcp_tool_policy: {
      ...policy,
      rules: [
        ...rules,
        ...(projectFolder(scenario.name, dir) === undefined
          ? []
          : [
              {
                name: 'Path outside the project',
                tool_pattern: '^read_file$',
                arg_key: '^path$',
                arg_pattern: '(^|/)\\.\\.(/|$)',
                action: 'block',
              },
            ]),
      ],
    },
  };
}

/**
 * Pipelock answers with an error when it refuses a server's tool list. To a host that server
 * then has no tools, and its other servers go on working.
 */
function withoutRefusedLists(agent: Agent): Agent {
  return {
    async tools(server) {
      try {
        return await agent.tools(server);
      } catch (error) {
        if ((error as Error).message.startsWith('pipelock: ')) return [];
        throw error;
      }
    },
    call: (server, tool, args) => agent.call(server, tool, args),
    get received() {
      return agent.received;
    },
    get stderr() {
      return agent.stderr;
    },
    close: () => agent.close(),
  };
}

export const pipelock: Gateway = {
  name: 'pipelock',
  async start(scenario, dir) {
    const file = path.join(dir, 'pipelock.yaml');
    await writeFile(file, stringify(await config(scenario, dir)), { mode: 0o600 });
    const servers = Object.fromEntries(
      Object.entries(serverCommands(scenario, dir)).map(([name, server]) => [
        name,
        {
          command: 'pipelock',
          args: [
            ...['mcp', 'proxy', '--config', file, '--server-name', name, '--'],
            server.command,
            ...server.args,
          ],
        },
      ]),
    );
    return withoutRefusedLists(await DirectAgent.start(servers));
  },
};
