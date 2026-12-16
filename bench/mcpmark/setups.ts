// The configurations the MCPMark runs are judged with. Each starts from a policy pack as
// `mcp-moat init` writes it, so the numbers are what a user of the pack would see. Labels are
// the packs' own, written before this replay existed (ADR 0030).
import { parseConfig, type ServerConfig } from '../../src/config.js';
import { renderConfig, trustRepositories } from '../../src/init-command.js';
import { packServer, type Run, type Setup } from './judge.js';

/**
 * The filesystem pack as `mcp-moat init --write` writes it. Each MCPMark run has its own
 * folder, and the server refuses paths outside it, so the folder here is the root.
 */
export const writesYaml = () => renderConfig(['filesystem'], '/', { write: true });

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
  const filesystemWrites = parseConfig(await writesYaml()).servers.filesystem;
  if (filesystemWrites === undefined) throw new Error('no filesystem pack');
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
      name: 'github-remember',
      service: 'github',
      describe: 'GitHub pack, the user allowing each destination until the session ends',
      server: () => github,
      answer: 'remember',
    },
    {
      name: 'github-own-repository',
      service: 'github',
      describe: "GitHub pack as init --trust writes it for the run's repository",
      server: githubTrusting,
    },
    {
      // MCPMark's repositories are private. This asks what the same runs would meet on a
      // public repository, such as an open-source project's: reads from it are not private.
      name: 'github-public-repository',
      service: 'github',
      describe: "GitHub pack, with the run's repository public",
      server: () => github,
      visibility: (run) => {
        const own = repositoryOf(run)?.toLowerCase();
        return (source) => (source.toLowerCase() === own ? 'public' : 'not public');
      },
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
      describe: 'filesystem pack as init --write writes it',
      server: () => filesystemWrites,
    },
    {
      name: 'notion',
      service: 'notion',
      describe: 'Notion pack as written by init',
      server: () => notion,
    },
    {
      name: 'notion-remember',
      service: 'notion',
      describe: 'Notion pack, the user allowing each destination until the session ends',
      server: () => notion,
      answer: 'remember',
    },
    {
      name: 'playwright',
      service: 'playwright',
      describe: 'Playwright pack as written by init',
      server: () => playwright,
    },
  ];
}
