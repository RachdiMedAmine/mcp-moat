import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { loadConfig } from '../src/config.js';
import { gatewayTransport, moatArgs } from './helpers.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'moat-init-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function init(...args: string[]) {
  const child = spawn(process.execPath, moatArgs(['init', ...args]));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const code = await new Promise((resolve) => child.once('close', resolve));
  return { code, stdout, stderr };
}

describe('mcp-moat init', () => {
  it('writes a config that loads, with every pack and its comments', async () => {
    const file = path.join(dir, 'all.yaml');
    // Characters that mean something in YAML, or to String.replace.
    const folder = path.join(dir, "a b's #1 $& {x}");
    await mkdir(folder);
    const packs = ['filesystem', 'github', 'notion', 'playwright'];
    const { code, stdout } = await init('--config', file, '--folder', folder, ...packs);
    expect(code).toBe(0);
    expect(stdout).toMatch(/Set GITHUB_PERSONAL_ACCESS_TOKEN and NOTION_TOKEN in/);
    expect(stdout).toContain(JSON.stringify(file));

    const config = await loadConfig(file);
    expect(Object.keys(config.servers)).toEqual(packs);
    expect(config.session.trifecta).toBe('ask');
    expect(config.servers.filesystem?.command?.at(-1)).toBe(folder.replaceAll('\\', '/'));
    expect(await readFile(file, 'utf8')).toContain('  # Files in one folder, read only.');
  });

  it('never overwrites a file', async () => {
    const file = path.join(dir, 'mine.yaml');
    await writeFile(file, 'mine');
    const { code, stderr } = await init('--config', file, 'notion');
    expect([code, stderr]).toEqual([2, expect.stringContaining('already exists')]);
    expect(await readFile(file, 'utf8')).toBe('mine');
  });

  it.each([
    ['no pack', [], /name a pack; there is filesystem, github, notion, playwright/],
    ['an unknown pack', ['slack'], /no pack named slack/],
    ['a path for a pack', ['../package'], /no pack named/],
    ['no folder for filesystem', ['filesystem'], /needs --folder/],
    ['a folder nothing uses', ['--folder', '.', 'notion'], /--folder is for/],
    ['a folder that is not there', ['--folder', 'nope', 'filesystem'], /is not a folder/],
    ['a pattern to trust', ['--trust', 'me/*', 'github'], /one repository by its full name/],
    ['trust without github', ['--trust', 'me/notes', 'notion'], /--trust is for the github/],
  ])('refuses %s', async (_, args, message) => {
    const file = path.join(dir, 'refused.yaml');
    const { code, stderr } = await init('--config', file, ...args);
    expect([code, stderr]).toEqual([2, expect.stringMatching(message)]);
    await expect(readFile(file)).rejects.toThrow();
  });

  it('lets the agent read the folder through the real server, and nothing else', async () => {
    const file = path.join(dir, 'files.yaml');
    const folder = path.join(dir, 'project');
    await mkdir(folder);
    await writeFile(path.join(folder, 'todo.txt'), 'buy milk');
    await init('--config', file, '--folder', folder, 'filesystem');
    // The same server from node_modules: npx would fetch it from the network.
    const installed = 'node_modules/@modelcontextprotocol/server-filesystem/dist/index.js';
    const source = await readFile(file, 'utf8');
    const local = source.replace(
      "npx, -y, '@modelcontextprotocol/server-filesystem@2.4.3'",
      `node, ${installed}`,
    );
    expect(local).not.toBe(source);
    await writeFile(file, local);

    const client = new Client({ name: 'moat-test', version: '0.0.0' });
    await client.connect(gatewayTransport(file));
    const call = async (name: string, args: Record<string, unknown>) =>
      JSON.stringify(await client.callTool({ name: `filesystem__${name}`, arguments: args }));
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).not.toContain('filesystem__write_file');
    expect(tools).toHaveLength(10);
    const todo = path.join(folder, 'todo.txt');
    expect(await call('read_text_file', { path: todo })).toContain('buy milk');
    expect(await call('read_text_file', { path: file })).toContain('"isError":true');
    expect(await call('write_file', { path: todo, content: 'x' })).toMatch(/Blocked by mcp-moat/);
    await client.close();
  });
});
