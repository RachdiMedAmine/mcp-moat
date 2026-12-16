// Runs against a built image, named in MOAT_IMAGE:
//
//   docker build -t mcp-moat . && MOAT_IMAGE=mcp-moat npx vitest run test/image.e2e.test.ts
//
// The image has to be built under the name it will be used by; see the Dockerfile.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const image = process.env.MOAT_IMAGE ?? '';
const tokens = {
  GITHUB_PERSONAL_ACCESS_TOKEN: 'github_pat_made_up',
  NOTION_TOKEN: 'ntn_made_up',
};
// Files the container writes have to belong to whoever runs the tests.
const user = process.getuid
  ? ['--user', `${String(process.getuid())}:${String(process.getgid?.())}`]
  : [];

let dir: string;
let project: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-image-'));
  project = path.join(dir, 'project');
  await mkdir(project);
  await writeFile(path.join(project, 'todo.txt'), 'buy milk');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function docker(...args: string[]) {
  const child = spawn('docker', args);
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  child.stdin.end();
  const code = await new Promise((resolve) => child.once('close', resolve));
  return { code, stdout, stderr };
}

const mount = (from: string, to: string) => ['-v', `${from}:${to}`];

/** Runs `init` in the image and returns the arguments of the client entry it prints. */
async function init(name: string, packs: string[]): Promise<{ config: string; args: string[] }> {
  const config = path.join(dir, name);
  await mkdir(config);
  const folder = packs.includes('filesystem') ? ['--folder', '/work'] : [];
  const mounts = [...mount(config, '/moat'), ...mount(project, '/work')];
  const run = await docker('run', '--rm', ...user, ...mounts, image, 'init', ...folder, ...packs);
  expect([run.code, run.stderr]).toEqual([0, '']);
  const entry = /^\{.*^\}/ms.exec(run.stdout)?.[0] ?? '';
  const { args } = (JSON.parse(entry) as { mcpServers: { moat: { args: string[] } } }).mcpServers
    .moat;
  return {
    config,
    args: args.map((arg) =>
      arg.replace('<config folder>', config).replace('<project folder>', project),
    ),
  };
}

const withOptions = (args: string[], ...options: string[]) => [
  ...args.slice(0, 1),
  ...user,
  ...options,
  ...args.slice(1),
];

async function connect(args: string[]) {
  const questions: string[] = [];
  const client = new Client(
    { name: 'moat-test', version: '0.0.0' },
    { capabilities: { elicitation: {} } },
  );
  client.setRequestHandler('elicitation/create', ({ params }) => {
    questions.push(params.message);
    return { action: 'decline' };
  });
  const env = { ...(process.env as Record<string, string>), ...tokens };
  await client.connect(new StdioClientTransport({ command: 'docker', args, env, stderr: 'pipe' }));
  const call = async (name: string, args: Record<string, unknown>) =>
    JSON.stringify(await client.callTool({ name, arguments: args }));
  return { client, questions, call };
}

describe.skipIf(image === '')('the Docker image', () => {
  it('serves the packs with the entry that init prints', async () => {
    const { config, args } = await init('all', ['filesystem', 'github', 'notion']);
    // Nothing here needs the network, so no request can leave with the made-up tokens.
    const { client, questions, call } = await connect(withOptions(args, '--network', 'none'));
    const { tools } = await client.listTools();
    const count = (server: string) => tools.filter((t) => t.name.startsWith(`${server}__`)).length;
    expect([count('filesystem'), count('github'), count('notion')]).toEqual([10, 46, 23]);

    expect(await call('filesystem__read_text_file', { path: '/work/todo.txt' })).toContain(
      'buy milk',
    );
    const issue = { method: 'create', owner: 'me', repo: 'public', title: 't', body: 'buy milk' };
    expect(await call('github__issue_write', issue)).toMatch(/Blocked by mcp-moat/);
    expect(questions).toEqual([expect.stringContaining('"me/public"')]);
    await client.close();

    expect((await readdir(config)).sort()).toEqual([
      'moat.audit',
      'moat.key',
      'moat.pins.json',
      'moat.yaml',
    ]);
  });

  it('runs without a network when no server needs one, and cannot change its own config', async () => {
    const { config, args } = await init('files', ['filesystem']);
    expect(args.join(' ')).toContain('--network none');
    const source = await readFile(path.join(config, 'moat.yaml'), 'utf8');
    // Let the agent write, anywhere the container allows.
    const loose = source
      .replace('write_file: deny', 'write_file: allow')
      .replace(', "/work"]', ', /work, /moat]');
    expect(loose).toContain('/work, /moat]');
    await writeFile(path.join(config, 'moat.yaml'), loose);
    const { client, call } = await connect(withOptions(args));
    for (const file of ['/moat/moat.yaml', '/work/todo.txt']) {
      expect(await call('filesystem__write_file', { path: file, content: 'x' })).toMatch(/EROFS/);
    }
    await client.close();
    expect(await readFile(path.join(config, 'moat.yaml'), 'utf8')).toBe(loose);
    expect(await readFile(path.join(project, 'todo.txt'), 'utf8')).toBe('buy milk');
  });

  it('refuses to start when its key, pins and audit log would be lost', async () => {
    const { config } = await init('only-file', ['notion']);
    const file = mount(path.join(config, 'moat.yaml'), '/moat/moat.yaml');
    const run = await docker('run', '--rm', '-i', '-e', 'NOTION_TOKEN=x', ...file, image);
    expect([run.code, run.stderr]).toEqual([
      2,
      expect.stringMatching(/cannot use the audit signing key/),
    ]);
  });

  it('stops at once when Docker asks it to', async () => {
    const { args } = await init('stop', ['filesystem']);
    const name = path.basename(dir);
    const { client } = await connect(withOptions(args, '--name', name));
    const start = Date.now();
    expect((await docker('stop', '--time', '20', name)).code).toBe(0);
    expect(Date.now() - start).toBeLessThan(10_000);
    await client.close();
  });

  it('offers no pack it has no server for', async () => {
    const run = await docker('run', '--rm', image, 'init', 'playwright');
    expect([run.code, run.stderr]).toEqual([2, expect.stringMatching(/in the image; there is/)]);
  });
});
