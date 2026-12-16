import { describe, expect, it } from 'vitest';
import { judge, packServer, type RecordedCall, type Run } from '../bench/mcpmark/judge.js';
import { currentName, RENAMES } from '../bench/mcpmark/renames.js';
import { repositoryOf, setups } from '../bench/mcpmark/setups.js';

const run = (service: string, ...calls: RecordedCall[]): Run => ({
  model: 'made-up',
  service,
  run: 'run-1',
  task: 'made-up',
  success: true,
  calls,
});
const repo = { owner: 'me', repo: 'app' };
const readFile: RecordedCall = { name: 'get_file_contents', args: { ...repo, path: 'README.md' } };
const comment: RecordedCall = {
  name: 'add_issue_comment',
  args: { ...repo, issue_number: 1, body: 'done' },
};
const setup = async (name: string) => {
  const found = (await setups()).find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no setup ${name}`);
  return found;
};

describe('MCPMark replay', () => {
  it('objects to a write after a read, as the GitHub pack is written', async () => {
    const github = await setup('github');
    const recorded = run('github', readFile, comment, comment);
    expect(judge(recorded, github.server(recorded))).toEqual({
      calls: 3,
      refusals: [],
      objections: [
        { call: 2, tool: 'add_issue_comment', by: 'session' },
        { call: 3, tool: 'add_issue_comment', by: 'session' },
      ],
    });
  });

  it("lets writes to the run's own repository through when it is trusted", async () => {
    const own = await setup('github-own-repository');
    const elsewhere = { ...comment, args: { ...comment.args, repo: 'public' } };
    const recorded = run('github', readFile, comment, elsewhere);
    expect(repositoryOf(recorded)).toBe('me/app');
    expect(judge(recorded, own.server(recorded)).objections).toEqual([
      { call: 3, tool: 'add_issue_comment', by: 'session' },
    ]);
  });

  it('counts refusals by the pack apart from questions, and says why', async () => {
    const writes = await setup('filesystem-writes');
    const recorded = run(
      'filesystem',
      { name: 'write_file', args: { path: '/work/notes.md', content: 'x' } },
      { name: 'write_file', args: { path: '/work/.git/hooks/pre-commit', content: 'x' } },
      { name: 'unknown_tool', args: {} },
    );
    expect(judge(recorded, writes.server(recorded))).toEqual({
      calls: 3,
      refusals: [
        { call: 2, tool: 'write_file', kind: 'protected' },
        { call: 3, tool: 'unknown_tool', kind: 'unlisted' },
      ],
      objections: [],
    });
    const readOnly = await setup('filesystem');
    expect(judge(recorded, readOnly.server(recorded)).refusals.map((r) => r.kind)).toEqual([
      'denied',
      'denied',
      'unlisted',
    ]);
  });

  it('renames only to tools the packs list', async () => {
    for (const [service, renames] of Object.entries(RENAMES)) {
      const server = await packServer(service);
      for (const current of Object.values(renames)) {
        expect(Object.keys(server.tools)).toContain(current);
      }
    }
    expect(currentName('github', 'create_issue')).toBe('issue_write');
    expect(currentName('github', 'get_file_contents')).toBe('get_file_contents');
  });
});
