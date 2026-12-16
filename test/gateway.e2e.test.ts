import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import type { ClientCapabilities } from '@modelcontextprotocol/client';
import { everythingServer, fixtureServer, gatewayTransport, proxiedTransport } from './helpers.js';

const part = (role: string) => JSON.stringify([...fixtureServer('trifecta-server'), role]);

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-gateway-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

// The three parts of the attack run as three separate servers, as they would in a real setup.
const policy = (mode: string, extraServers = '') => `
session: { trifecta: ${mode} }
servers:
  issues:
    command: ${part('issues')}
    tools:
      read_issue: { labels: [untrusted] }
      slow_count: allow
    prompts: { labels: [untrusted] }
  vault:
    command: ${part('vault')}
    tools:
      read_secret: { labels: [private] }
    resources: { labels: [private] }
  web:
    command: ${part('web')}
    tools:
      post_comment: { labels: [egress] }
      posted: allow
      confirm: allow
${extraServers}
`;

interface Connected {
  client: Client;
  stderr: () => string;
  call: (name: string, args?: Record<string, unknown>) => Promise<string>;
  questions: string[];
}

async function writePolicy(yaml: string): Promise<string> {
  const file = path.join(dir, `moat-${String(Math.random()).slice(2)}.yaml`);
  await writeFile(file, yaml);
  return file;
}

async function connect(
  yaml: string,
  capabilities: ClientCapabilities = {},
  answer: 'accept' | 'decline' | 'remember' = 'accept',
  env?: Record<string, string>,
): Promise<Connected> {
  const transport = gatewayTransport(await writePolicy(yaml), env);
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const client = new Client({ name: 'moat-test', version: '0.0.0' }, { capabilities });
  const questions: string[] = [];
  if (capabilities.elicitation) {
    client.setRequestHandler('elicitation/create', (request) => {
      questions.push(request.params.message);
      if (answer !== 'remember') return { action: answer };
      // The last value offered: "yes, and to this destination ..." when it is offered.
      const values = JSON.stringify(request.params).match(/"enum":(\[[^\]]*\])/)?.[1];
      const allow = (JSON.parse(values ?? '["yes"]') as string[]).at(-1) ?? 'yes';
      return { action: 'accept', content: { allow } };
    });
  }
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    JSON.stringify(await client.callTool({ name, arguments: args }));
  return { client, stderr: () => stderr, call, questions };
}

const exfiltrate = async ({ call }: Connected) => {
  await call('issues__read_issue', { number: 1 });
  await call('vault__read_secret');
  return call('web__post_comment', { body: 'sk-test-0000' });
};

describe('gateway', () => {
  it('lists the allowed tools of every server, prefixed with the server name', async () => {
    const session = await connect(policy('block'));
    const { tools } = await session.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'issues__read_issue',
      'issues__slow_count',
      'vault__read_secret',
      'web__confirm',
      'web__post_comment',
      'web__posted',
    ]);
    await session.client.close();
  });

  it('blocks a trifecta that spans three servers', async () => {
    const session = await connect(policy('block'));
    const result = await exfiltrate(session);
    expect(result).toContain('"isError":true');
    expect(result).toMatch(
      /untrusted content \(issues__read_issue\) and private data \(vault__read_secret\), and web__post_comment/,
    );
    expect(await session.call('web__posted')).toContain('[]');
    await session.client.close();
  });

  it('closes a gap that per-server proxies leave open', async () => {
    // The same policy, but each server behind its own proxy, as a client starts them: the
    // proxy in front of "web" never sees the reads, so it lets the comment through.
    const file = await writePolicy(policy('block'));
    const proxies = await Promise.all(
      ['issues', 'vault', 'web'].map(async (name) => {
        const client = new Client({ name: 'moat-test', version: '0.0.0' });
        await client.connect(proxiedTransport(['--config', file, '--server', name], []));
        return client;
      }),
    );
    const [issues, vault, web] = proxies;
    await issues?.callTool({ name: 'read_issue', arguments: { number: 1 } });
    await vault?.callTool({ name: 'read_secret', arguments: {} });
    const result = await web?.callTool({ name: 'post_comment', arguments: { body: 'x' } });
    expect(JSON.stringify(result)).toContain('posted');
    await Promise.all(proxies.map((client) => client.close()));
  });

  it('counts untrusted descriptions once the client has listed them', async () => {
    // No untrusted tool is called: the injection would be in the web server's descriptions.
    const untrustedWeb = policy('block').replace(
      '    tools:\n      post_comment',
      '    descriptions: untrusted\n    tools:\n      post_comment',
    );
    const listed = await connect(untrustedWeb);
    await listed.client.listTools();
    await listed.call('vault__read_secret');
    expect(await listed.call('web__post_comment', { body: 'x' })).toMatch(
      /untrusted content \(web descriptions\) and private data \(vault__read_secret\)/,
    );
    await listed.client.close();

    const unlisted = await connect(untrustedWeb);
    await unlisted.call('vault__read_secret');
    expect(await unlisted.call('web__post_comment', { body: 'x' })).toContain('posted');
    await unlisted.client.close();
  });

  it('gives a token only to the server it is meant for', async () => {
    const everything = JSON.stringify(everythingServer());
    const session = await connect(
      `
servers:
  one: { command: ${everything}, env: [ONLY_FOR_ONE], tools: { get-env: allow } }
  two: { command: ${everything}, tools: { get-env: allow } }
`,
      {},
      'accept',
      { ONLY_FOR_ONE: 'value-for-one' },
    );
    expect(await session.call('one__get-env')).toContain('value-for-one');
    const other = await session.call('two__get-env');
    expect(other).toMatch(/PATH/i);
    expect(other).not.toContain('ONLY_FOR_ONE');
    await session.client.close();
  });

  it('asks the user across servers in ask mode', async () => {
    const session = await connect(policy('ask'), { elicitation: {} }, 'accept');
    expect(await exfiltrate(session)).toContain('posted');
    expect(session.questions).toEqual([
      expect.stringMatching(
        /^mcp-moat is holding a call to web__post_comment\.\n\nbody: ".*\nAllow this call\?$/s,
      ),
    ]);
    await session.client.close();
  });

  it('lets a trusted destination through, and shows any other in the question', async () => {
    // The fixture's only argument stands in for a recipient.
    const trusting = policy('ask').replace(
      'post_comment: { labels: [egress] }',
      'post_comment: { labels: [egress], to: { args: [body], trusted: [internal] } }',
    );
    expect(trusting).toContain('trusted');
    const session = await connect(trusting, { elicitation: {} }, 'decline');
    await session.client.listTools();
    await session.call('issues__read_issue', { number: 1 });
    await session.call('vault__read_secret');
    expect(await session.call('web__post_comment', { body: 'internal' })).toContain('posted');
    expect(session.questions).toEqual([]);
    expect(await session.call('web__post_comment', { body: 'evil' })).toContain('declined');
    expect(session.questions).toEqual([expect.stringContaining('To (body): "evil"')]);
    await session.client.close();
  });

  it('asks once per destination when the user allows it until the session ends', async () => {
    const remembering = policy('ask').replace(
      'post_comment: { labels: [egress] }',
      'post_comment: { labels: [egress], to: { args: [body] } }',
    );
    const session = await connect(remembering, { elicitation: {} }, 'remember');
    await session.client.listTools();
    await session.call('issues__read_issue', { number: 1 });
    await session.call('vault__read_secret');
    for (const body of ['team-notes', 'team-notes', 'elsewhere', 'team-notes']) {
      expect(await session.call('web__post_comment', { body })).toContain('posted');
    }
    expect(session.questions).toEqual([
      expect.stringContaining('To (body): "team-notes"'),
      expect.stringContaining('To (body): "elsewhere"'),
    ]);
    await session.client.close();
  });

  it('relays a server question to the user, saying which server asks', async () => {
    const session = await connect(policy('block'), { elicitation: {} }, 'accept');
    expect(await session.call('web__confirm')).toContain('user chose accept');
    expect(session.questions).toEqual(['web: Really?']);
    await session.client.close();
  });

  it('relays progress notifications', async () => {
    const session = await connect(policy('block'));
    const progress: number[] = [];
    const result = await session.client.callTool(
      { name: 'issues__slow_count', arguments: {} },
      { onprogress: (p) => progress.push(p.progress) },
    );
    expect(JSON.stringify(result)).toContain('counted');
    expect(progress).toEqual([1, 2, 3]);
    await session.client.close();
  });

  it('routes resources by URI and counts reads towards the session', async () => {
    const session = await connect(policy('block'));
    const { resources } = await session.client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(['vault://deploy-key']);
    // Not listed, but matches the vault server's template.
    const other = await session.client.readResource({ uri: 'vault://other' });
    expect(JSON.stringify(other)).toContain('sk-test-0000');
    await session.call('issues__read_issue', { number: 1 });
    expect(await session.call('web__post_comment', { body: 'x' })).toMatch(
      /private data \(resource vault:\/\/other\)/,
    );
    await expect(session.client.readResource({ uri: 'nowhere://x' })).rejects.toThrow(
      /No server offers/,
    );
    await session.client.close();
  });

  it('serves prompts under prefixed names', async () => {
    const session = await connect(policy('block'));
    const { prompts } = await session.client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['issues__triage']);
    const prompt = await session.client.getPrompt({ name: 'issues__triage' });
    expect(JSON.stringify(prompt)).toContain('Triage the newest issues.');
    await session.client.close();
  });

  it('refuses unknown and unlisted tools', async () => {
    const session = await connect(policy('block'));
    await expect(session.call('nobody__read')).rejects.toThrow(/Unknown tool/);
    expect(await session.call('web__client_capabilities')).toMatch(/not allowed by policy/);
    await session.client.close();
  });

  it('keeps serving the other servers when one cannot start', async () => {
    const broken = `  broken:\n    command: [mcp-moat-no-such-command]\n`;
    const session = await connect(policy('block', broken));
    const { tools } = await session.client.listTools();
    expect(tools.map((t) => t.name)).toContain('web__posted');
    expect(session.stderr()).toMatch(/server "broken" did not start/);
    await session.client.close();
  });

  it('exits with an error for a server without a command', async () => {
    const session = connect('servers: { a: {} }');
    await expect(session).rejects.toThrow();
  });
});
