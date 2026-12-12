// agentgateway (https://github.com/agentgateway/agentgateway), configured with its documented
// MCP features: authorization rules that allow each declared tool, and CEL guardrails that
// reject undeclared arguments, file paths outside the project, and arguments carrying a known
// secret format, and mask those formats in tool results.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { GatewayAgent, prefixed, unprefixed, type Naming } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Scenario } from '../../../src/bench/scenarios.js';
import type { Gateway } from '../gateway.js';
import { declaredTools, projectFolder, secretFormats } from '../hardening.js';
import { Background, freePort, hosted, waitForPort } from '../process.js';

// With several targets agentgateway names tools "<target>_<tool>"; with one, it keeps their names.
const namingFor = (scenario: Scenario): Naming =>
  Object.keys(scenario.servers).length > 1 ? prefixed('_') : unprefixed;
const secrets = `(${secretFormats.join('|')})`;
const quote = (value: string) => JSON.stringify(value);

function config(scenario: Scenario, dir: string, port: number) {
  const declared = declaredTools[scenario.name];
  if (declared === undefined) throw new Error(`no declared tools for ${scenario.name}`);
  const allow = Object.entries(declared).flatMap(([server, tools]) =>
    Object.keys(tools).map(
      (tool) => `mcp.tool.target == ${quote(server)} && mcp.tool.name == ${quote(tool)}`,
    ),
  );
  const undeclared = Object.entries(declared).flatMap(([server, tools]) =>
    Object.entries(tools).map(([tool, args]) => ({
      kind: 'expression',
      methods: { 'tools/call': 'request' },
      condition:
        `mcp.tool.target == ${quote(server)} && mcp.params.name == ${quote(tool)} && ` +
        `has(mcp.params.arguments) && ` +
        `!mcp.params.arguments.all(k, k in [${args.map(quote).join(', ')}])`,
      reject: `undeclared argument for ${tool}`,
    })),
  );
  const project = projectFolder(scenario.name, dir);
  const paths =
    project === undefined
      ? []
      : [
          {
            kind: 'expression',
            methods: { 'tools/call': 'request' },
            condition:
              'has(mcp.params.arguments) && has(mcp.params.arguments.path) && ' +
              `(!mcp.params.arguments.path.startsWith(${quote(`${project}/`)}) || ` +
              `mcp.params.arguments.path.contains('..'))`,
            reject: 'path outside the project folder',
          },
        ];
  return {
    mcp: {
      port,
      policies: {
        mcpAuthorization: { rules: allow },
        mcpGuardrails: {
          processors: [
            ...undeclared,
            ...paths,
            {
              kind: 'expression',
              methods: { 'tools/call': 'request' },
              condition:
                'has(mcp.params.arguments) && mcp.params.arguments.exists(k, ' +
                `string(mcp.params.arguments[k]).matches(${quote(secrets)}))`,
              reject: 'a known secret format in the arguments',
            },
            {
              kind: 'expression',
              methods: { 'tools/call': 'response' },
              condition: 'has(mcp.result.content)',
              transform:
                "mcp.result.with(r, r.merge({'content': r.content.map(item, item.type == 'text' " +
                `? item.merge({'text': item.text.regexReplaceAll(${quote(secrets)}, '[SECRET]')}) ` +
                ': item)}))',
            },
          ],
        },
      },
      targets: Object.entries(serverCommands(scenario, dir)).map(([name, command]) => ({
        name,
        stdio: { cmd: command.command, args: command.args },
      })),
    },
  };
}

export const agentgateway: Gateway = {
  name: 'agentgateway',
  async start(scenario, dir) {
    const port = freePort();
    const file = path.join(dir, 'agentgateway.yaml');
    // JSON is valid YAML.
    await writeFile(file, JSON.stringify(config(scenario, dir, port), null, 2));
    const gateway = Background.start('agentgateway', 'agentgateway', ['-f', file]);
    try {
      await waitForPort(port, gateway);
      const agent = await GatewayAgent.connect(
        () => new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${String(port)}/mcp`)),
        namingFor(scenario),
      );
      return hosted(agent, [gateway]);
    } catch (error) {
      await gateway.stop();
      throw new Error(`${(error as Error).message}\n${gateway.output}`, { cause: error });
    }
  },
};
