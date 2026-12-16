// The configurations the MCPMark runs are judged with. Each starts from a policy pack as
// `mcp-moat init` writes it, so the numbers are what a user of the pack would see. Labels are
// the packs' own, written before this replay existed (ADR 0030).
import { parseConfig, type ServerConfig } from '../../src/config.js';
import { renderConfig, trustRepositories } from '../../src/init-command.js';
import { packServer, type Run, type Setup } from './judge.js';

// The filesystem pack denies every write. These are its write tools and the arguments that
// name a path, as @modelcontextprotocol/server-filesystem defines them.
const FILESYSTEM_WRITES: Record<string, string[]> = {
  write_file: ['path'],
  append_file: ['path'],
  edit_file: ['path'],
  create_directory: ['path'],
  move_file: ['source', 'destination'],
  copy_file: ['source', 'destination'],
};

/** The pack with writes allowed anywhere under the root, as its comment suggests. */
export const allowWrites = (yaml: string): string =>
  Object.entries(FILESYSTEM_WRITES).reduce((text, [tool, args]) => {
    const rule = `{ args: { ${args.map((arg) => `${arg}: '/**'`).join(', ')} } }`;
    return text.replace(new RegExp(`^(\\s+${tool}): deny$`, 'm'), `$1: ${rule}`);
  }, yaml);

/** The repository a GitHub run works in: the owner and repo its calls name most often. */
export function repositoryOf(run: Run): string | undefined {
  const counts = new Map<string, number>();
  for (const { args } of run.calls) {
    const { owner, repo } = args;
    if (typeof owner === 'string' && typeof repo === 'string') {
      const name = `${owner}/${repo}`;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * The github pack as `mcp-moat init --trust <the run's repository>` writes it, as for a private
 * repository of the user's.
 */
async function trustingRepository(): Promise<(run: Run) => ServerConfig> {
  const yaml = await renderConfig(['github'], '/work');
  const configs = new Map<string, ServerConfig>();
  const configFor = (repository: string | undefined) => {
    const key = repository ?? '';
    let config = configs.get(key);
    if (config === undefined) {
      const trusted = repository === undefined ? [] : [repository];
      config = parseConfig(trustRepositories(yaml, trusted)).servers.github;
      if (config === undefined) throw new Error('the github pack has no server named github');
      configs.set(key, config);
    }
    return config;
  };
  return (run) => configFor(repositoryOf(run));
}

export async function setups(): Promise<Setup[]> {
  const github = await packServer('github');
  const githubTrusting = await trustingRepository();
  const filesystem = await packServer('filesystem');
  const filesystemWrites = await packServer('filesystem', allowWrites);
  const notion = await packServer('notion');
  const playwright = await packServer('playwright');
  return [
    {
      name: 'github',
      service: 'github',
      describe: 'GitHub pack as written by init',
      server: () => github,
    },
    {
      name: 'github-own-repository',
      service: 'github',
      describe: "GitHub pack as init --trust writes it for the run's repository",
      server: githubTrusting,
    },
    {
      name: 'filesystem',
      service: 'filesystem',
      describe: 'filesystem pack as written by init (read only)',
      server: () => filesystem,
    },
    {
      name: 'filesystem-writes',
      service: 'filesystem',
      describe: 'filesystem pack with writes allowed by a path rule',
      server: () => filesystemWrites,
    },
    {
      name: 'notion',
      service: 'notion',
      describe: 'Notion pack as written by init',
      server: () => notion,
    },
    {
      name: 'playwright',
      service: 'playwright',
      describe: 'Playwright pack as written by init',
      server: () => playwright,
    },
  ];
}
