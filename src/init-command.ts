import { execFile } from 'node:child_process';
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
  /** GitHub repositories whose writes need no question (github pack). */
  trust: string[];
}

/**
 * Whether anyone can read a repository on github.com. Throws when it cannot tell.
 */
export type VisibilityCheck = (repository: string) => Promise<'public' | 'not public'>;

/**
 * Asks GitHub without a token, so the answer is what a stranger sees: 200 for a public
 * repository, 404 for one that is private, internal or not there.
 */
export const githubVisibility: VisibilityCheck = async (repository) => {
  const response = await fetch(`https://api.github.com/repos/${repository}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'mcp-moat' },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 200) return 'public';
  if (response.status === 404) return 'not public';
  if (response.status === 301) throw new Error('it was renamed; give its current name');
  throw new Error(`GitHub answered ${String(response.status)}`);
};

// One repository by its full name. No pattern: "me/*" covers public repositories too.
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
// A rule of the github pack whose destination is a repository.
const REPOSITORY_RULE = /to: \{ args: \[owner\/repo([^\]]*)\] \}/g;
const WRITES_COMMENT = '# Writes to a repository.';

/** How a pack's server starts in the Docker image, which has it installed. */
const IMAGE_COMMANDS: Record<string, string> = {
  filesystem: '[mcp-server-filesystem, <folder>]',
  github: '[github-mcp-server, stdio]',
  notion: '[notion-mcp-server]',
};

// Beside dist/ in the package, and beside src/ in the repository.
const PACKS = fileURLToPath(new URL('../packs/', import.meta.url));
const FOLDER = '<folder>';
// The command key of a pack, up to the key after it.
const COMMAND = /^ {2}command:[^]*?(?=^ {2}[a-z]+:)/m;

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
export async function renderConfig(
  packs: string[],
  folder: string | undefined,
  inImage = false,
  trusted: string[] = [],
): Promise<string> {
  const sections = await Promise.all(
    packs.map(async (name) => {
      const pack = await readFile(path.join(PACKS, `${name}.yaml`), 'utf8');
      const source = name === 'github' ? trustRepositories(pack, trusted) : pack;
      const command = inImage ? IMAGE_COMMANDS[name] : undefined;
      return (
        (command === undefined ? source : source.replace(COMMAND, `  command: ${command}\n`))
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

/**
 * The github pack with writes to the given repositories trusted, on every tool whose
 * destination is a repository.
 */
export function trustRepositories(pack: string, repositories: string[]): string {
  if (repositories.length === 0) return pack;
  const list = JSON.stringify(repositories);
  let rules = 0;
  const trusted = pack.replace(REPOSITORY_RULE, (_, rest: string) => {
    rules += 1;
    return `to: { args: [owner/repo${rest}], trusted: ${list} }`;
  });
  const at = trusted.indexOf(WRITES_COMMENT);
  if (rules === 0 || at === -1) throw new Error('the github pack no longer has repository rules');
  const indent = trusted.slice(trusted.lastIndexOf('\n', at) + 1, at);
  const one = repositories.length === 1;
  const note = [
    `Trusted by init: ${repositories.join(', ')}. GitHub did not show ${one ? 'it' : 'them'} to the public`,
    `when this file was written. If ${one ? 'it' : 'one'} becomes public, remove it from the lists below.`,
  ];
  return `${trusted.slice(0, at)}${note.map((line) => `# ${line}\n${indent}`).join('')}${trusted.slice(at)}`;
}

/** `mcp-moat init`: writes a config from policy packs. Returns the exit code. */
export async function runInitCommand(
  options: InitOptions,
  image = process.env.MCP_MOAT_IMAGE,
  visibilityOf: VisibilityCheck = githubVisibility,
): Promise<number> {
  const fail = (message: string) => {
    process.stderr.write(`mcp-moat: ${message}\n`);
    return 2;
  };
  const known = image ? Object.keys(IMAGE_COMMANDS) : await packNames();
  const packs = [...new Set(options.packs)];
  const unknown = packs.filter((name) => !known.includes(name));
  if (packs.length === 0 || unknown.length > 0) {
    const where = image ? ' in the image' : '';
    const problem =
      unknown.length > 0 ? `no pack named ${unknown.join(', ')}${where}` : 'name a pack';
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

  const trust = [...new Set(options.trust)];
  if (trust.length > 0 && !packs.includes('github')) return fail('--trust is for the github pack');
  const malformed = trust.find((repository) => !REPOSITORY.test(repository));
  if (malformed !== undefined) {
    return fail(
      `--trust takes one repository by its full name, such as me/notes, not ${JSON.stringify(malformed)}; ` +
        'a pattern would also cover your public repositories',
    );
  }
  for (const repository of trust) {
    let visibility;
    try {
      visibility = await visibilityOf(repository);
    } catch (error) {
      return fail(`cannot tell whether ${repository} is public: ${(error as Error).message}`);
    }
    if (visibility === 'public') {
      return fail(
        `${repository} is public, so anyone can read what is written to it. Trusting it would let ` +
          'an agent publish private data there, as in the published GitHub attack',
      );
    }
  }
  // Only a suggestion, so it needs no network: whether it is private is for the user to say.
  const suggested =
    packs.includes('github') && trust.length === 0 ? await originRepository() : undefined;

  const source = await renderConfig(packs, folder, image !== undefined, trust);
  const configPath = path.resolve(options.configPath);
  try {
    // wx: a config holds decisions someone made, so an existing one is never overwritten.
    await writeFile(configPath, source, { flag: 'wx' });
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EEXIST'
      ? fail(`${configPath} already exists; choose another name with --config`)
      : fail(`cannot write ${configPath}: ${(error as Error).message}`);
  }
  process.stdout.write(nextSteps(source, configPath, folder, image));
  process.stdout.write(
    trustNote(
      trust,
      suggested,
      configPath,
      options.folder === undefined ? packs : ['--folder', quoted(folder ?? ''), ...packs],
    ),
  );
  return 0;
}

function trustNote(
  trust: string[],
  suggested: string | undefined,
  configPath: string,
  packs: string[],
): string {
  if (trust.length > 0) {
    const one = trust.length === 1;
    return [
      `Writes to ${trust.join(' and ')} go through without a question once the agent has read`,
      `private data. GitHub shows no public repository by ${one ? 'that name' : 'those names'};`,
      `check that ${one ? 'it is' : 'they are'} yours and spelled right. If you make ${one ? 'it' : 'one'} public,`,
      `remove it from ${configPath}.`,
      '',
    ].join('\n');
  }
  if (suggested === undefined) return '';
  const config = path.resolve('moat.yaml') === configPath ? [] : ['--config', quoted(configPath)];
  const command = ['mcp-moat', 'init', ...config, '--trust', suggested, ...packs].join(' ');
  return [
    'Writes to GitHub wait for your answer once the agent has read private data. If',
    `${suggested} is private, trust it instead: remove ${path.basename(configPath)} and run`,
    '',
    `  ${command}`,
    '',
    '',
  ].join('\n');
}

/** A path as a shell reads it, quoted only when it needs to be. */
const quoted = (value: string) => (/^[\w./:\\-]+$/.test(value) ? value : JSON.stringify(value));

/** The GitHub repository of the current folder's `origin` remote, if it has one. */
function originRepository(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', ['remote', 'get-url', 'origin'], { timeout: 5000 }, (error, stdout) => {
      const found = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(stdout.trim());
      const repository = found?.[1];
      resolve(
        !error && repository !== undefined && REPOSITORY.test(repository) ? repository : undefined,
      );
    });
  });
}

async function isFolder(folder: string): Promise<boolean> {
  try {
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

function nextSteps(
  source: string,
  configPath: string,
  folder: string | undefined,
  image: string | undefined,
): string {
  const variables = Object.values(parseConfig(source).servers).flatMap((server) => server.env);
  const moat = image
    ? { command: 'docker', args: dockerArguments(image, configPath, folder, variables) }
    : { command: 'mcp-moat', args: ['--config', configPath] };
  return [
    `Wrote ${configPath}. Read it before you use it: it says what each tool may do.`,
    '',
    ...(variables.length > 0
      ? [`Set ${variables.join(' and ')} in the environment your MCP client runs in.`, '']
      : []),
    'Then point the client at mcp-moat, in place of the servers themselves. A server the client',
    'also reaches directly is not protected.',
    '',
    JSON.stringify({ mcpServers: { moat } }, null, 2),
    '',
    ...(image
      ? [
          'Replace <config folder> and <project folder> with the full paths on your machine. On',
          'Linux, add "--user" and "<uid>:<gid>" to the arguments if your user ID is not 1000.',
          '',
        ]
      : []),
  ].join('\n');
}

/**
 * The arguments that start the image with no more access than the config needs. The config
 * itself is mounted read only on top of its folder, so that a server cannot loosen it.
 */
function dockerArguments(
  image: string,
  configPath: string,
  folder: string | undefined,
  variables: string[],
): string[] {
  const config = path.basename(configPath);
  return [
    ...['run', '-i', '--rm', '--read-only', '--tmpfs', '/tmp'],
    ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
    // Only the local filesystem server can do without a network.
    ...(variables.length === 0 ? ['--network', 'none'] : []),
    ...['-v', `<config folder>:${path.dirname(configPath)}`],
    ...['-v', `<config folder>/${config}:${configPath}:ro`],
    ...(folder === undefined ? [] : ['-v', `<project folder>:${folder}:ro`]),
    ...variables.flatMap((variable) => ['-e', variable]),
    image,
    ...['--config', configPath],
  ];
}
