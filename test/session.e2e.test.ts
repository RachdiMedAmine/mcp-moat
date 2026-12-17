import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { type ClientCapabilities } from '@modelcontextprotocol/client';
import { fixtureServer, proxiedTransport } from './helpers.js';

const trifectaServer = [...fixtureServer('trifecta-server'), 'all'];

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-session-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const policy = (mode: string, extra = '') => `
session: { trifecta: ${mode} }
servers:
  all:
    tools:
      read_issue: { labels: [untrusted] }
      read_secret: { labels: [private] }
      post_comment: { labels: [egress] }
      posted: allow
      client_capabilities: allow
      ask_model: allow
${extra}
`;

interface Connected {
  client: Client;
  stderr: () => string;
  call: (name: string, args?: Record<string, unknown>) => Promise<string>;
}

async function connect(
  yaml: string,
  capabilities: ClientCapabilities = {},
  elicitationAnswer: 'accept' | 'decline' | 'remember' = 'accept',
): Promise<Connected & { questions: string[] }> {
  const file = path.join(dir, `moat-${String(Math.random()).slice(2)}.yaml`);
  await writeFile(file, yaml);
  const transport = proxiedTransport(['--config', file, '--server', 'all'], trifectaServer);
  let stderr = '';
  transport.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const client = new Client({ name: 'moat-test', version: '0.0.0' }, { capabilities });
  const questions: string[] = [];
  if (capabilities.elicitation) {
    client.setRequestHandler('elicitation/create', (request) => {
      questions.push(request.params.message);
      if (elicitationAnswer !== 'remember') return { action: elicitationAnswer };
      // The last value offered: "yes, and to this destination ..." when it is offered.
      const values = JSON.stringify(request.params).match(/"enum":(\[[^\]]*\])/)?.[1];
      const allow = (JSON.parse(values ?? '["yes"]') as string[]).at(-1) ?? 'yes';
      return { action: 'accept', content: { allow } };
    });
  }
  if (capabilities.sampling) {
    client.setRequestHandler('sampling/createMessage', () => ({
      role: 'assistant' as const,
      content: { type: 'text' as const, text: 'hi' },
      model: 'test',
    }));
  }
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return JSON.stringify(result);
  };
  return { client, stderr: () => stderr, call, questions };
}

const exfiltrate = async ({ call }: Connected) => {
  await call('read_issue', { number: 1 });
  await call('read_secret');
  return call('post_comment', { body: 'sk-test-0000' });
};

describe('session tracking through the proxy', () => {
  it('blocks the egress call of a trifecta, so nothing is posted', async () => {
    const session = await connect(policy('block'));
    const result = await exfiltrate(session);
    expect(result).toContain('"isError":true');
    expect(result).toMatch(/untrusted content \(read_issue\) and private data \(read_secret\)/);
    expect(await session.call('posted')).toContain('[]');
    expect(session.stderr()).toMatch(/trifecta block: /);
    await session.client.close();
  });

  it('blocks it in the other order too', async () => {
    const session = await connect(policy('block'));
    await session.call('read_secret');
    await session.call('read_issue', { number: 1 });
    expect(await session.call('post_comment', { body: 'x' })).toContain('"isError":true');
    await session.client.close();
  });

  it('allows egress before the session saw both kinds of data', async () => {
    const session = await connect(policy('block'));
    await session.call('read_secret');
    expect(await session.call('post_comment', { body: 'status update' })).toContain('posted');
    await session.client.close();
  });

  it('lets it through in log mode and says so', async () => {
    const session = await connect(policy('log'));
    expect(await exfiltrate(session)).toContain('posted');
    expect(session.stderr()).toMatch(/trifecta log: .*allowed because the mode is "log"/);
    await session.client.close();
  });

  describe('ask mode', () => {
    it('posts when the user approves', async () => {
      const session = await connect(policy('ask'), { elicitation: {} }, 'accept');
      expect(await exfiltrate(session)).toContain('posted');
      expect(await session.call('posted')).toContain('sk-test-0000');
      expect(session.stderr()).toMatch(/approved by the user/);
      await session.client.close();
    });

    it('asks once per destination when the user allows it until the session ends', async () => {
      const yaml = policy('ask').replace(
        'post_comment: { labels: [egress] }',
        'post_comment: { labels: [egress], to: { args: [body] } }',
      );
      const session = await connect(yaml, { elicitation: {} }, 'remember');
      await session.client.listTools();
      await session.call('read_issue', { number: 1 });
      await session.call('read_secret');
      for (const body of ['team-notes', 'team-notes', 'elsewhere']) {
        expect(await session.call('post_comment', { body })).not.toContain('isError":true');
      }
      expect(session.questions).toEqual([
        expect.stringContaining('To (body): "team-notes"'),
        expect.stringContaining('To (body): "elsewhere"'),
      ]);
      await session.client.close();
    });

    it('blocks when the user declines', async () => {
      const session = await connect(policy('ask'), { elicitation: {} }, 'decline');
      expect(await exfiltrate(session)).toMatch(/declined by the user.*"isError":true/);
      expect(await session.call('posted')).toContain('[]');
      await session.client.close();
    });

    it('blocks when the client cannot ask the user', async () => {
      const session = await connect(policy('ask'));
      expect(await exfiltrate(session)).toMatch(/no elicitation support/);
      await session.client.close();
    });
  });
});

describe('resources, prompts and sampling through the proxy', () => {
  it('turns resources off by default, hiding the capability', async () => {
    const session = await connect(policy('block'));
    expect(session.client.getServerCapabilities()?.resources).toBeUndefined();
    // listResources() would answer locally from the missing capability; ask the proxy itself.
    await expect(session.client.request({ method: 'resources/list', params: {} })).rejects.toThrow(
      /turned off/,
    );
    await session.client.close();
  });

  it('counts a resource read towards the session when resources are allowed', async () => {
    const session = await connect(policy('block', '    resources: { labels: [private] }'));
    const { resources } = await session.client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(['vault://deploy-key']);
    await session.call('read_issue', { number: 1 });
    await session.client.readResource({ uri: 'vault://deploy-key' });
    expect(await session.call('post_comment', { body: 'x' })).toMatch(
      /private data \(resource vault:\/\/deploy-key\)/,
    );
    await session.client.close();
  });

  it('keeps sampling from the server unless allowed', async () => {
    const session = await connect(policy('block'), { sampling: {} });
    expect(await session.call('client_capabilities')).not.toContain('sampling');
    expect(await session.call('ask_model')).toContain('sampling failed');
    await session.client.close();

    const allowed = await connect(policy('block', '    sampling: allow'), { sampling: {} });
    expect(await allowed.call('ask_model')).toContain('model said');
    await allowed.client.close();
  });
});
