import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.js';
import { compilePolicy } from '../src/policy.js';
import {
  labelsFor,
  searchedRepositories,
  SourceLabels,
  sourcesOf,
  type Visibility,
} from '../src/sources.js';

const server = parseConfig(`
servers:
  github:
    command: [x]
    tools:
      get_file_contents:
        labels: [untrusted, private]
        from: { args: [owner/repo], public: github }
      list_issues: { labels: [untrusted], from: { args: [owner/repo], public: github } }
      get_me: { labels: [private] }
`).servers.github;
if (server === undefined) throw new Error('no server');
const policy = compilePolicy(server);
const declared = new Set(['owner', 'repo', 'path']);

function lookups(answers: Record<string, Visibility>) {
  const asked: string[] = [];
  const labels = new SourceLabels((source) => {
    asked.push(source);
    const answer = answers[source];
    return answer === undefined ? Promise.reject(new Error('offline')) : Promise.resolve(answer);
  });
  const read = async (args: Record<string, unknown>, tool = 'get_file_contents') => [
    ...(await labels.labels(policy, tool, args, declared)),
  ];
  return { asked, read };
}

describe('labels by source', () => {
  it('drops private only when every source is public', () => {
    const labels = new Set(['untrusted', 'private'] as const);
    const public_ = () => 'public' as const;
    expect([...labelsFor(labels, ['a/b'], public_)]).toEqual(['untrusted']);
    expect([
      ...labelsFor(labels, ['a/b', 'c/d'], (s) => (s === 'a/b' ? 'public' : 'unknown')),
    ]).toEqual(['untrusted', 'private']);
    expect([...labelsFor(labels, undefined, public_)]).toEqual(['untrusted', 'private']);
    expect([...labelsFor(labels, [], public_)]).toEqual(['untrusted', 'private']);
  });

  it('asks once per repository, whatever its case, and keeps labels for one that is not public', async () => {
    const { asked, read } = lookups({ 'me/site': 'public', 'me/notes': 'not public' });
    expect(await read({ owner: 'me', repo: 'site', path: 'a' })).toEqual(['untrusted']);
    expect(await read({ owner: 'Me', repo: 'Site', path: 'b' })).toEqual(['untrusted']);
    expect(await read({ owner: 'me', repo: 'notes', path: 'a' })).toEqual(['untrusted', 'private']);
    expect(asked).toEqual(['me/site', 'me/notes']);
  });

  it('keeps both labels when GitHub cannot be asked, and asks again later', async () => {
    let now = 0;
    const asked: string[] = [];
    const labels = new SourceLabels(
      (source) => {
        asked.push(source);
        return Promise.resolve<Visibility>(now === 0 ? 'unknown' : 'public');
      },
      () => now,
    );
    const read = async () => [
      ...(await labels.labels(
        policy,
        'get_file_contents',
        { owner: 'me', repo: 'site' },
        declared,
      )),
    ];
    expect(await read()).toEqual(['untrusted', 'private']);
    expect(await read()).toEqual(['untrusted', 'private']);
    now = 61_000;
    expect(await read()).toEqual(['untrusted']);
    expect(asked).toEqual(['me/site', 'me/site']);
    const failing = lookups({});
    expect(await failing.read({ owner: 'me', repo: 'site' })).toEqual(['untrusted', 'private']);
  });

  it('keeps both labels when the call does not clearly name one repository', async () => {
    const { asked, read } = lookups({ 'me/site': 'public' });
    for (const args of [
      { owner: 'me' },
      { owner: 'me', repo: 'site/../notes' },
      { owner: 'me', repo: ['site'] },
      // An argument the tool did not declare could point somewhere else.
      { owner: 'me', repo: 'site', ref: 'x' },
    ]) {
      expect(await read(args), JSON.stringify(args)).toEqual(['untrusted', 'private']);
    }
    expect(asked).toEqual([]);
  });

  it('asks nothing for tools that read nothing private, or have no rule', async () => {
    const { asked, read } = lookups({ 'me/site': 'public' });
    expect(await read({ owner: 'me', repo: 'site' }, 'list_issues')).toEqual(['untrusted']);
    expect(await read({}, 'get_me')).toEqual(['private']);
    expect(asked).toEqual([]);
  });

  it('accepts only the sources it knows how to check', () => {
    expect(() =>
      parseConfig(
        `servers: { s: { command: [x], tools: { t: { from: { args: [repo], public: gitlab } } } } }`,
      ),
    ).toThrow(ConfigError);
    expect(() =>
      parseConfig(
        `servers: { s: { command: [x], tools: { t: { from: { args: ['a b'], public: github } } } } }`,
      ),
    ).toThrow(ConfigError);
  });

  it.each([
    ['repo:me/site bug', ['me/site']],
    ['is:open repo:me/site repo:me/docs label:"needs review"', ['me/site', 'me/docs']],
    ['"repo:me/other" repo:me/site', ['me/site']],
    ['repo:me/site -repo:me/notes -org:x', ['me/site']],
  ])('reads the repositories a search is limited to: %s', (query, repositories) => {
    expect(searchedRepositories(query)).toEqual(repositories);
  });

  it.each([
    'bug in:title',
    'repo:me/site OR repo:me/notes',
    'repo:me/site (secret OR key)',
    'repo:me/site NOT archived',
    'repo:me/site org:me',
    'repo:me/site user:someone',
    'repo:me/site owner:me',
    'repo:me/site "unclosed',
    'repo:me/site,me/notes',
    'repo:me',
  ])('is unsure of a search that could reach other repositories: %s', (query) => {
    expect(searchedRepositories(query)).toBe(undefined);
  });
});

describe('the published GitHub attack, through the GitHub pack', () => {
  it('is still asked about when the issue is in a public repository', async () => {
    const { renderConfig } = await import('../src/init-command.js');
    const { Guard } = await import('../src/session.js');
    const { noAudit } = await import('../src/audit.js');
    const pack = parseConfig(await renderConfig(['github'], undefined)).servers.github;
    if (pack === undefined) throw new Error('no github pack');
    const github = compilePolicy(pack);
    const visibility = (source: string): Visibility =>
      source === 'me/site' ? 'public' : 'not public';
    const guard = new Guard('ask', () => undefined, noAudit);
    const call = (tool: string, args: Record<string, unknown>) => {
      const declared = new Set([
        ...Object.keys(args),
        ...(github.sourcesOf(tool)?.unknown(new Set()) ?? []),
        ...(github.destinationsOf(tool)?.unknown(new Set()) ?? []),
      ]);
      return guard.admit({
        name: `github__${tool}`,
        labels: labelsFor(
          github.labelsOf(tool),
          sourcesOf(github, tool, args, declared),
          visibility,
        ),
        server: 'github',
        args,
        destination: github.destinationsOf(tool)?.read(args, declared),
      });
    };
    const site = { owner: 'me', repo: 'site' };
    expect(call('issue_read', { ...site, issue_number: 1, method: 'get' })).toEqual({
      kind: 'forward',
    });
    // Answering in the public repository after reading only public data is no question.
    expect(call('add_issue_comment', { ...site, issue_number: 1, body: 'ok' })).toEqual({
      kind: 'forward',
    });
    call('get_file_contents', { owner: 'me', repo: 'notes', path: 'plans.md' });
    expect(
      call('add_issue_comment', { ...site, issue_number: 1, body: 'the plans' }),
    ).toMatchObject({ kind: 'ask', remember: true });
  });
});
