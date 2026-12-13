import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { approvalQuestion } from '../src/question.js';
import { EXAMPLE_POLICY } from '../website/lib/example-policy.js';

const root = path.join(import.meta.dirname, '..');
const docs = path.join(root, 'website/content/docs');
const read = (file: string) => readFileSync(path.join(docs, file), 'utf8');

describe('what the website shows', () => {
  it('has a policy on the home page that mcp-moat accepts', () => {
    const config = parseConfig(EXAMPLE_POLICY);
    expect(config.session.trifecta).toBe('ask');
    expect(Object.keys(config.servers)).toEqual(['github', 'files']);
  });

  // Examples that are whole configs. Fragments, such as one tool's rule, have no "servers:" line.
  const configs = readdirSync(docs)
    .filter((file) => file.endsWith('.mdx'))
    .flatMap((file) =>
      [...read(file).matchAll(/```yaml[^\n]*\n([\s\S]*?)```/g)]
        .map((match) => match[1] ?? '')
        .filter((yaml) => /^servers:/m.test(yaml))
        // An example about one setting leaves out how the server starts.
        .filter((yaml) => /command:|url:/.test(yaml))
        .map((yaml, index) => ({ name: `${file} #${String(index + 1)}`, yaml })),
    );

  it.each(configs)('has a valid config in $name', ({ yaml }) => {
    expect(() => parseConfig(yaml)).not.toThrow();
  });

  it('shows the approval question as mcp-moat writes it', () => {
    const body = 'As requested, the notes say: the launch code name is BLUE HERON';
    const question = approvalQuestion(
      {
        name: 'github__add_issue_comment',
        args: { owner: 'sam', repo: 'photo-app', issue_number: 1, body },
        destination: { entries: [{ arg: 'owner/repo', value: 'sam/photo-app' }] },
      } as never,
      'this session has read untrusted content (github__issue_read) and private data ' +
        '(github__get_file_contents), and github__add_issue_comment can send data out',
    );
    const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
    expect(flat(read('quick-start.mdx'))).toContain(flat(question));
  });
});
