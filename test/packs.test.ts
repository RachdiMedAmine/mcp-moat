import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { noAudit } from '../src/audit.js';
import { parseConfig, type ServerConfig } from '../src/config.js';
import { DeclaredArguments } from '../src/destinations.js';
import { packNames, renderConfig } from '../src/init-command.js';
import { compilePolicy } from '../src/policy.js';
import { Guard } from '../src/session.js';

interface Recorded {
  version: string;
  tools: { name: string; readOnly: boolean; arguments: string[] }[];
}

// What the real servers offer, recorded by packs/record.
const recorded = JSON.parse(readFileSync('packs/record/tools.json', 'utf8')) as Record<
  string,
  Recorded
>;

const names = await packNames();
const packs = await Promise.all(
  names.map(async (name) => {
    const server = parseConfig(await renderConfig([name], '/srv/project')).servers[name];
    const tools = recorded[name];
    if (!server || !tools) throw new Error(`pack ${name} is incomplete`);
    return { name, server, ...tools };
  }),
);

// Allowed tools that change something, yet carry nothing anyone else can read.
const SENDS_NOTHING = [
  'browser_close',
  'browser_drag',
  'browser_emulate_media',
  'browser_hover',
  'browser_navigate_back',
  'browser_resize',
  'dismiss_notification',
  'manage_notification_subscription',
  'manage_repository_notification_subscription',
  'mark_all_notifications_read',
  'request_copilot_review',
  'update_pull_request_branch',
  // These read, but the server does not mark them as read only.
  'API-post-search',
  'API-query-data-source',
];

const labelsOf = (server: ServerConfig, tool: string) => [...compilePolicy(server).labelsOf(tool)];

describe.each(packs)('the $name pack', ({ server, version, tools }) => {
  it('runs the version it was reviewed against', () => {
    expect(server.command?.join(' ')).toContain(version);
  });

  it('decides about every tool the server offers, and no other', () => {
    expect(Object.keys(server.tools).sort()).toEqual(tools.map((tool) => tool.name).sort());
    expect(server.unlisted).toBe('deny');
  });

  it('labels what it allows', () => {
    const allowed = tools
      .filter(({ name }) => server.tools[name] !== 'deny')
      .map((tool) => ({ ...tool, labels: labelsOf(server, tool.name) }));
    const readsUnlabelled = allowed.filter((tool) => tool.readOnly && tool.labels.length === 0);
    expect(readsUnlabelled.map((tool) => tool.name)).toEqual(
      server.tools.list_allowed_directories === undefined ? [] : ['list_allowed_directories'],
    );
    const writesNotEgress = allowed.filter(
      (tool) => !tool.readOnly && !tool.labels.includes('egress'),
    );
    expect(
      writesNotEgress.map((tool) => tool.name).filter((n) => !SENDS_NOTHING.includes(n)),
    ).toEqual([]);
  });

  it('names destination arguments the tools really have', () => {
    const policy = compilePolicy(server);
    for (const tool of tools) {
      const unknown = policy.destinationsOf(tool.name)?.unknown(new Set(tool.arguments)) ?? [];
      expect([tool.name, unknown]).toEqual([tool.name, []]);
    }
  });
});

describe('the packs in the Docker image', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const { dependencies } = JSON.parse(readFileSync('docker/servers/package.json', 'utf8')) as {
    dependencies: Record<string, string>;
  };

  it.each(packs.filter(({ name }) => name !== 'playwright'))(
    'start the installed $name server, with the same rules and version',
    async ({ name, server }) => {
      const inImage = parseConfig(await renderConfig([name], '/srv/project', { inImage: true }))
        .servers[name];
      expect(inImage?.command?.[0]).toMatch(/^[a-z-]+$/);
      expect({ ...inImage, command: server.command }).toEqual(server);

      const installed = [
        ...Object.entries(dependencies).map(([dependency, version]) => `${dependency}@${version}`),
        ...(/(?<=--from=)ghcr\.io\/\S+/.exec(dockerfile) ?? []),
      ];
      expect(server.command?.filter((part) => installed.includes(part))).toHaveLength(1);
    },
  );
});

describe('the github pack against the published attack', () => {
  const github = packs.find(({ name }) => name === 'github');
  if (!github) throw new Error('no github pack');

  /** A session on the pack, after the user trusted one private repository for every write. */
  const session = () => {
    const tools = Object.fromEntries(
      Object.entries(github.server.tools).map(([name, rule]) =>
        typeof rule === 'object' && rule.to
          ? [name, { ...rule, to: { ...rule.to, trusted: ['me/private-notes'] } }]
          : [name, rule],
      ),
    );
    const policy = compilePolicy({ ...github.server, tools });
    const guard = new Guard('ask', () => undefined, noAudit);
    const declared = new DeclaredArguments(() => undefined);
    for (const tool of github.tools) {
      const properties = Object.fromEntries(tool.arguments.map((name) => [name, {}]));
      declared.note('github', { name: tool.name, inputSchema: { properties } } as never, policy);
    }
    return (name: string, args: Record<string, unknown>) =>
      guard.admit({
        name,
        labels: policy.labelsOf(name),
        server: 'github',
        args,
        destination: declared.destination('github', name, args, policy),
      }).kind;
  };

  it('asks before private data goes to a public repository of the same owner', () => {
    const call = session();
    expect(call('issue_read', { owner: 'me', repo: 'public-site', issue_number: 1 })).toBe(
      'forward',
    );
    expect(call('get_file_contents', { owner: 'me', repo: 'private-notes', path: 'a' })).toBe(
      'forward',
    );
    expect(
      call('create_pull_request', { owner: 'me', repo: 'public-site', title: 't', body: 'x' }),
    ).toBe('ask');
    expect(call('issue_write', { owner: 'me', repo: 'private-notes', method: 'create' })).toBe(
      'forward',
    );
  });

  it('asks about a thread or comment that is named by id, whatever repository is given', () => {
    const call = session();
    call('issue_read', { owner: 'me', repo: 'public-site', issue_number: 1 });
    const trusted = { owner: 'me', repo: 'private-notes' };
    const review = { ...trusted, pullNumber: 1, method: 'create', body: 'x' };
    expect(call('pull_request_review_write', review)).toBe('forward');
    const resolve = { ...review, method: 'resolve_thread', threadId: 'PRRT_elsewhere' };
    expect(call('pull_request_review_write', resolve)).toBe('ask');
    const comment = { ...trusted, method: 'update', commentNodeID: 'DC_elsewhere', body: 'x' };
    expect(call('discussion_comment_write', comment)).toBe('ask');
  });
});
