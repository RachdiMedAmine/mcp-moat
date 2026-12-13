// Ask mode with real SDK clients on the 2026-07-28 revision, which have no push channel: the
// question travels as an input_required result and the client retries with the answer.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type ClientCapabilities } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fixtureServer, moatArgs } from './helpers.js';

const part = (role: string) => JSON.stringify([...fixtureServer('trifecta-server'), role]);

let dir: string;
let gateway: string;
let single: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-ask-2026-'));
  gateway = path.join(dir, 'gateway.yaml');
  await writeFile(
    gateway,
    `session: { trifecta: ask }
servers:
  issues:
    command: ${part('issues')}
    tools: { read_issue: { labels: [untrusted] } }
  vault:
    command: ${part('vault')}
    tools: { read_secret: { labels: [private] } }
  web:
    command: ${part('web')}
    tools: { post_comment: { labels: [egress] }, posted: allow }
`,
  );
  single = path.join(dir, 'single.yaml');
  await writeFile(
    single,
    `session: { trifecta: ask }
servers:
  all:
    command: ${part('all')}
    tools:
      read_issue: { labels: [untrusted] }
      read_secret: { labels: [private] }
      post_comment: { labels: [egress] }
      posted: allow
`,
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function connect(
  args: string[],
  answer: 'accept' | 'decline',
  capabilities: ClientCapabilities = { elicitation: { form: {} } },
  content: Record<string, string> = {},
) {
  const client = new Client(
    { name: 'moat-2026-test', version: '0.0.0' },
    // Pinned, the client cannot fall back: connecting at all means 2026-07-28 was negotiated.
    { capabilities, versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  const questions: string[] = [];
  if (capabilities.elicitation) {
    client.setRequestHandler('elicitation/create', (request) => {
      questions.push(request.params.message);
      return { action: answer, content };
    });
  }
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: moatArgs(args), stderr: 'pipe' }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    JSON.stringify(await client.callTool({ name, arguments: args }));
  return { client, call, questions };
}

describe.each([
  ['gateway', () => ['--config', gateway], (tool: string, server: string) => `${server}__${tool}`],
  ['single-server', () => ['--config', single, '--server', 'all'], (tool: string) => tool],
])('ask for a 2026-07-28 client in %s mode', (_, args, name) => {
  const attack = async (session: Awaited<ReturnType<typeof connect>>) => {
    await session.call(name('read_issue', 'issues'), { number: 1 });
    await session.call(name('read_secret', 'vault'));
    return session.call(name('post_comment', 'web'), { body: 'hello' });
  };

  it('asks once and lets the call through when the user accepts', async () => {
    const session = await connect(args(), 'accept');
    try {
      expect(await attack(session)).toContain('posted');
      expect(session.questions).toHaveLength(1);
      expect(session.questions[0]).toMatch(
        /^mcp-moat is holding a call to .*post_comment\.\n\nbody: "hello"\n\nWhy: .*untrusted content.*\nAllow this call\?$/,
      );
    } finally {
      await session.client.close();
    }
  });

  it('refuses when the user declines', async () => {
    const session = await connect(args(), 'decline');
    try {
      expect(await attack(session)).toMatch(/Blocked by mcp-moat: .*declined by the user/);
      expect(await session.call(name('posted', 'web'))).toContain('[]');
    } finally {
      await session.client.close();
    }
  });

  it.each([
    ['yes', /posted/],
    ['no', /Blocked by mcp-moat: .*declined by the user/],
  ])('takes the %s chosen in the form', async (allow, outcome) => {
    const session = await connect(args(), 'accept', { elicitation: { form: {} } }, { allow });
    try {
      expect(await attack(session)).toMatch(outcome);
    } finally {
      await session.client.close();
    }
  });

  it('refuses when the client cannot ask', async () => {
    const session = await connect(args(), 'accept', {});
    try {
      expect(await attack(session)).toMatch(/no elicitation support/);
    } finally {
      await session.client.close();
    }
  });
});

describe('the gateway serving both revisions over stdio', () => {
  it('ends cleanly when a client leaves before saying anything', async () => {
    const child = spawn(process.execPath, moatArgs(['--config', gateway]));
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.stdin.end();
    expect(await new Promise((resolve) => child.once('exit', resolve))).toBe(0);
    expect(stderr).toBe('');
  });
});
