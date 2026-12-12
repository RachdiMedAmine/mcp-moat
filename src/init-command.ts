import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from './config.js';

export interface InitOptions {
  /** The config file to write. */
  configPath: string;
  packs: string[];
  /** The folder the filesystem pack may read. */
  folder: string | undefined;
}

// Beside dist/ in the package, and beside src/ in the repository.
const PACKS = fileURLToPath(new URL('../packs/', import.meta.url));
const FOLDER = '<folder>';

const HEADER = `# Written by mcp-moat init. It is yours to change; mcp-moat never rewrites it.
#
# Tools that are not listed are denied. When you move a server to another version, look at what
# changed ("mcp-moat pin --check") before you allow new tools.

session:
  # Once a session has read untrusted and private data, calls that can send data out wait for
  # your answer. "block" refuses them instead.
  trifecta: ask

servers:
`;

export async function packNames(): Promise<string[]> {
  const files = await readdir(PACKS);
  return files
    .filter((file) => file.endsWith('.yaml'))
    .map((file) => path.basename(file, '.yaml'))
    .sort();
}

/** A config made of the named packs, with their comments. */
export async function renderConfig(packs: string[], folder: string | undefined): Promise<string> {
  const sections = await Promise.all(
    packs.map(async (name) => {
      const source = await readFile(path.join(PACKS, `${name}.yaml`), 'utf8');
      return (
        source
          // Quoted as JSON, which YAML reads as it is, whatever the path holds. A function, so
          // that "$&" in a path is not taken for a replacement pattern.
          .replace(FOLDER, () => JSON.stringify((folder ?? FOLDER).replaceAll('\\', '/')))
          .trimEnd()
          .split(/\r?\n/)
          .map((line) => (line === '' ? line : `  ${line}`))
          .join('\n')
      );
    }),
  );
  return `${HEADER}${sections.join('\n\n')}\n`;
}

/** `mcp-moat init`: writes a config from policy packs. Returns the exit code. */
export async function runInitCommand(options: InitOptions): Promise<number> {
  const fail = (message: string) => {
    process.stderr.write(`mcp-moat: ${message}\n`);
    return 2;
  };
  const known = await packNames();
  const packs = [...new Set(options.packs)];
  const unknown = packs.filter((name) => !known.includes(name));
  if (packs.length === 0 || unknown.length > 0) {
    const problem = unknown.length > 0 ? `no pack named ${unknown.join(', ')}` : 'name a pack';
    return fail(`${problem}; there is ${known.join(', ')}`);
  }

  const needsFolder = packs.includes('filesystem');
  if (needsFolder !== (options.folder !== undefined)) {
    return fail(
      needsFolder
        ? 'the filesystem pack needs --folder, the folder the agent may read'
        : '--folder is for the filesystem pack',
    );
  }
  const folder = options.folder === undefined ? undefined : path.resolve(options.folder);
  if (folder !== undefined && !(await isFolder(folder))) return fail(`${folder} is not a folder`);

  const source = await renderConfig(packs, folder);
  const configPath = path.resolve(options.configPath);
  try {
    // wx: a config holds decisions someone made, so an existing one is never overwritten.
    await writeFile(configPath, source, { flag: 'wx' });
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST'
      ? fail(`${configPath} already exists; choose another name with --config`)
      : fail(`cannot write ${configPath}: ${(error as Error).message}`);
  }
  process.stdout.write(nextSteps(source, configPath));
  return 0;
}

async function isFolder(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

function nextSteps(source: string, configPath: string): string {
  const variables = Object.values(parseConfig(source).servers).flatMap((server) => server.env);
  const client = {
    mcpServers: { moat: { command: 'mcp-moat', args: ['--config', configPath] } },
  };
  return [
    `Wrote ${configPath}. Read it before you use it: it says what each tool may do.`,
    '',
    ...(variables.length > 0
      ? [`Set ${variables.join(' and ')} in the environment your MCP client runs in.`, '']
      : []),
    'Then point the client at mcp-moat, in place of the servers themselves. A server the client',
    'also reaches directly is not protected.',
    '',
    JSON.stringify(client, null, 2),
    '',
  ].join('\n');
}
