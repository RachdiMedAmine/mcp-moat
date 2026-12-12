import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { fixtureServer, gatewayTransport, proxiedTransport } from './helpers.js';

// Built at run time so no file in the repository looks like it holds a real credential.
const GITHUB = `ghp_${'aB3'.repeat(12)}`;
const AWS = `AKIA${'Q7'.repeat(8)}`;

let dir: string;
let files: string;
const filesystem = () => [
  process.execPath,
  path.resolve('node_modules/@modelcontextprotocol/server-filesystem/dist/index.js'),
  files,
];
const part = (role: string) => JSON.stringify([...fixtureServer('trifecta-server'), role]);

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-redaction-'));
  files = path.join(dir, 'project');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(files));
  await writeFile(
    path.join(files, '.env'),
    `GITHUB_TOKEN=${GITHUB}\nAWS_ACCESS_KEY_ID=${AWS}\nDEBUG=true\n`,
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function writePolicy(yaml: string): Promise<string> {
  const file = path.join(dir, `moat-${String(Math.random()).slice(2)}.yaml`);
  await writeFile(file, yaml);
  return file;
}

const text = (result: unknown) => JSON.stringify(result);

describe('secret redaction with the reference filesystem server', () => {
  it('takes secrets out of a file the agent reads, in single-server mode', async () => {
    const config = await writePolicy(`
servers:
  files:
    tools: { read_text_file: allow }
`);
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(proxiedTransport(['--config', config, '--server', 'files'], filesystem()));
    try {
      const read = text(
        await client.callTool({
          name: 'read_text_file',
          arguments: { path: path.join(files, '.env') },
        }),
      );
      expect(read).toContain('GITHUB_TOKEN=[redacted:github-token]');
      expect(read).toContain('AWS_ACCESS_KEY_ID=[redacted:aws-access-key]');
      expect(read).toContain('DEBUG=true');
      expect(read).not.toContain(GITHUB);

      // The server's error repeats the path it was given, secret and all.
      const missing = text(
        await client
          .callTool({
            name: 'read_text_file',
            arguments: { path: path.join(files, GITHUB) },
          })
          .catch((error: unknown) => String(error)),
      );
      expect(missing).toContain('[redacted:github-token]');
      expect(missing).not.toContain(GITHUB);
    } finally {
      await client.close();
    }
  });

  it('blocks a secret on its way out, and records kinds, never values', async () => {
    const config = await writePolicy(`
servers:
  files:
    command: ${JSON.stringify(filesystem())}
    tools: { read_text_file: { labels: [private] } }
  web:
    command: ${part('web')}
    tools:
      post_comment: { labels: [egress] }
      posted: allow
`);
    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(gatewayTransport(config));
    try {
      const read = text(
        await client.callTool({
          name: 'files__read_text_file',
          arguments: { path: path.join(files, '.env') },
        }),
      );
      expect(read).not.toContain(GITHUB);
      // The model may have the secret from somewhere mcp-moat never saw: it is stopped at egress.
      const post = text(
        await client.callTool({
          name: 'web__post_comment',
          arguments: { body: `found it: ${GITHUB}` },
        }),
      );
      expect(post).toMatch(/Blocked by mcp-moat: .*1 github-token/);
      expect(text(await client.callTool({ name: 'web__posted', arguments: {} }))).toContain('[]');
      expect(
        text(await client.callTool({ name: 'web__post_comment', arguments: { body: 'hi' } })),
      ).toContain('posted');
    } finally {
      await client.close();
    }

    const auditDir = config.replace(/\.yaml$/, '.audit');
    let log = '';
    for (let i = 0; i < 50 && !log.includes('"end"'); i++) {
      const [name] = await readdir(auditDir).catch(() => []);
      log = name === undefined ? '' : await readFile(path.join(auditDir, name), 'utf8');
      if (!log.includes('"end"')) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(log).toContain('"event":"redacted"');
    // The server returns the file twice, as text and as structured content: both are counted.
    expect(log).toContain('"kinds":{"aws-access-key":2,"github-token":2}');
    expect(log).toContain('"by":"secrets"');
    expect(log).not.toContain(GITHUB);
    expect(log).not.toContain(AWS);
  });
});
