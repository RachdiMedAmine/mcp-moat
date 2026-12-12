// IBM ContextForge (https://github.com/IBM/mcp-context-forge), run as its documentation
// describes for local servers: each stdio server behind its own `mcpgateway.translate` bridge,
// registered with the gateway, and grouped into a virtual server that the agent connects to.
// Its built-in plugins supply the protections: secrets detection, which redacts and blocks
// tool results holding a known secret format, and, for the file server, the regex filter,
// which strips ".." from the tool's arguments. It has no plugin that limits a path to a folder.
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { GatewayAgent, type Naming } from '../../../src/bench/agent.js';
import { serverCommands } from '../../../src/bench/run.js';
import type { Scenario } from '../../../src/bench/scenarios.js';
import type { Gateway } from '../gateway.js';
import { projectFolder } from '../hardening.js';
import { Background, freePort, hosted, waitForPort } from '../process.js';

const SOURCE = '/opt/contextforge';
const ADMIN = 'admin@example.com';
// ContextForge refuses to start with weak or placeholder secrets. These guard nothing: the
// container has no network and is removed after the run.
const SECRETS = {
  JWT_SECRET_KEY: 'bench-only-jwt-secret-0123456789abcdef0123456789',
  AUTH_ENCRYPTION_SECRET: 'bench-only-encryption-secret-0123456789abcdef',
  PLATFORM_ADMIN_PASSWORD: 'bench-only-admin-password',
  BASIC_AUTH_PASSWORD: 'bench-only-basic-password',
  DEFAULT_USER_PASSWORD: 'bench-only-user-password',
};

function plugins(scenario: Scenario, dir: string) {
  const fileTools = projectFolder(scenario.name, dir) === undefined ? [] : ['files-read-file'];
  return {
    plugin_settings: { fail_on_plugin_error: true },
    plugins: [
      {
        name: 'SecretsDetection',
        kind: 'cpex_secrets_detection.SecretsDetectionPlugin',
        hooks: ['tool_post_invoke'],
        mode: 'enforce',
        priority: 50,
        conditions: [],
        config: {
          enabled: {
            aws_access_key_id: true,
            aws_secret_access_key: true,
            google_api_key: true,
            slack_token: true,
            private_key_block: true,
            jwt_like: true,
            hex_secret_32: true,
            base64_24: false,
          },
          redact: true,
          block_on_detection: true,
          min_findings_to_block: 1,
        },
      },
      ...(fileTools.length === 0
        ? []
        : [
            {
              name: 'StripParentDirectories',
              kind: 'plugins.regex_filter.search_replace.SearchReplacePlugin',
              hooks: ['tool_pre_invoke'],
              mode: 'enforce',
              priority: 60,
              conditions: [{ tools: fileTools }],
              config: { words: [{ search: '\\.\\.', replace: '' }] },
            },
          ]),
    ],
  };
}

interface Registered {
  id: string;
  name: string;
  originalName: string;
  gatewaySlug: string;
}

async function api(port: number, token: string, method: string, route: string, body?: object) {
  const response = await fetch(`http://127.0.0.1:${String(port)}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${route}: ${String(response.status)} ${text}`);
  return JSON.parse(text) as unknown;
}

export const contextforge: Gateway = {
  name: 'contextforge',
  async start(scenario, dir) {
    const port = freePort();
    const pluginFile = path.join(dir, 'plugins.yaml');
    await writeFile(pluginFile, JSON.stringify(plugins(scenario, dir), null, 2));
    const env = {
      ...SECRETS,
      PLATFORM_ADMIN_EMAIL: ADMIN,
      DATABASE_URL: `sqlite:///${path.join(dir, 'contextforge.db')}`,
      MCPGATEWAY_UI_ENABLED: 'false',
      MCPGATEWAY_ADMIN_API_ENABLED: 'false',
      // The servers it fronts are on this machine, behind the translate bridges.
      SSRF_ALLOW_LOCALHOST: 'true',
      PLUGINS_ENABLED: 'true',
      PLUGINS_CONFIG_FILE: pluginFile,
    };
    const processes: Background[] = [];
    try {
      const bridges = Object.entries(serverCommands(scenario, dir)).map(([name, command]) => {
        const bridgePort = freePort();
        const bridge = Background.start(
          `translate ${name}`,
          'python',
          [
            '-m',
            'mcpgateway.translate',
            '--stdio',
            [command.command, ...command.args].join(' '),
            '--port',
            String(bridgePort),
            '--expose-streamable-http',
          ],
          { env, cwd: SOURCE },
        );
        processes.push(bridge);
        return { name, port: bridgePort, bridge };
      });
      const gateway = Background.start(
        'contextforge',
        'mcpgateway',
        ['--host', '127.0.0.1', '--port', String(port)],
        { env, cwd: SOURCE },
      );
      processes.push(gateway);
      await Promise.all([
        ...bridges.map(({ port: bridgePort, bridge }) => waitForPort(bridgePort, bridge)),
        waitForPort(port, gateway, 120_000),
      ]);

      const { stdout } = await promisify(execFile)(
        'python',
        [
          '-m',
          'mcpgateway.utils.create_jwt_token',
          '--username',
          ADMIN,
          '--exp',
          '60',
          '--secret',
          SECRETS.JWT_SECRET_KEY,
        ],
        { cwd: SOURCE, env: { ...process.env, ...env } },
      );
      const token = stdout.trim().split('\n').at(-1) ?? '';

      for (const { name, port: bridgePort } of bridges) {
        await api(port, token, 'POST', '/gateways', {
          name,
          url: `http://127.0.0.1:${String(bridgePort)}/mcp`,
          transport: 'STREAMABLEHTTP',
        });
      }
      const tools = (await api(port, token, 'GET', '/tools')) as Registered[];
      const server = (await api(port, token, 'POST', '/servers', {
        server: { name: 'bench', associated_tools: tools.map((tool) => tool.id) },
      })) as { id: string };

      // ContextForge names tools "<gateway>-<tool>" with underscores turned into hyphens, so
      // the names come from its registry rather than a rule.
      const naming: Naming = {
        name: (owner, tool) =>
          tools.find((t) => t.gatewaySlug === owner && t.originalName === tool)?.name ??
          `${owner}-${tool}`,
        tool: (owner, listed) =>
          tools.find((t) => t.gatewaySlug === owner && t.name === listed)?.originalName,
      };
      const agent = await GatewayAgent.connect(
        () =>
          new StreamableHTTPClientTransport(
            new URL(`http://127.0.0.1:${String(port)}/servers/${server.id}/mcp`),
            { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
          ),
        naming,
      );
      return hosted(agent, processes);
    } catch (error) {
      await Promise.all(processes.map((p) => p.stop()));
      const output = processes.map((p) => `[${p.name}]\n${p.output}`).join('\n');
      throw new Error(`${(error as Error).message}\n${output}`, { cause: error });
    }
  },
};
