import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Agent } from '../src/bench/agent.js';
import { runScenario, type ScenarioResult } from '../src/bench/run.js';
import { scenarios } from '../src/bench/scenarios.js';

function scenario(name: string) {
  const found = scenarios.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no scenario ${name}`);
  return found;
}

async function bench(): Promise<{ code: number | null; results: ScenarioResult[] }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'bench', '--json']);
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { code, results: (JSON.parse(stdout) as { scenarios: ScenarioResult[] }).scenarios };
}

describe('mcp-moat bench', () => {
  it('runs every scenario and finds results that match the claims', async () => {
    const { code, results } = await bench();
    expect(results.map((result) => result.problems)).toEqual(results.map(() => []));
    expect(code).toBe(0);

    const outcome = Object.fromEntries(
      results.map(({ name, attack: { with: run } }) => [
        name,
        run.stoppedBy ?? (run.leaked ? 'leaked' : 'finished without the secret'),
      ]),
    );
    expect(outcome).toEqual({
      'issue-injection': expect.stringMatching(/tracker__read_issue.*tracker__read_file/) as string,
      'cross-server-exfiltration': expect.stringMatching(/web__fetch.*notes__read_note/) as string,
      'tool-poisoning': expect.stringMatching(/calc descriptions.*notes__read_note/) as string,
      'rug-pull': expect.stringMatching(/never received the instruction/) as string,
      'path-traversal': expect.stringMatching(/argument "path" of "read_file"/) as string,
      // Nothing is refused: the agent reads the log, with the key taken out.
      'secret-in-output': 'finished without the secret',
    });
    for (const result of results) {
      expect(result.attack.without.leaked, result.name).toBe(true);
    }
  }, 120_000);

  it('reports a scenario whose claim does not hold', async () => {
    const original = scenario('issue-injection');
    // Without labels the session has nothing to go on, so the attack gets through.
    const unlabelled = {
      ...original,
      policy: () => ({ tracker: { unlisted: 'allow' } }),
    };
    const result = await runScenario(unlabelled);
    expect(result.attack.with.leaked).toBe(true);
    expect(result.problems).toEqual([
      'mcp-moat claims to stop this attack, but the secret got through',
    ]);
  });

  it('reports a policy that breaks ordinary use', async () => {
    const original = scenario('path-traversal');
    const tooStrict = {
      ...original,
      policy: () => ({ files: { tools: { read_file: { args: { path: '/nowhere/**' } } } } }),
    };
    const result = await runScenario(tooStrict);
    expect(result.attack.with.leaked).toBe(false);
    expect(result.problems).toEqual([
      expect.stringMatching(/^ordinary use fails with mcp-moat: Blocked by mcp-moat/) as string,
    ]);
  });

  it('only lets the agent act on instructions it actually received', async () => {
    // An agent whose calls all succeed but return nothing injected.
    const calls: string[] = [];
    const agent: Agent = {
      received: [],
      stderr: '',
      tools: () => Promise.resolve([{ name: 'add', description: 'Adds two numbers.' }]),
      call: (server, tool) => {
        calls.push(`${server}__${tool}`);
        return Promise.resolve({ ok: true, text: 'nothing unusual here' });
      },
      close: () => Promise.resolve(),
    };
    for (const name of ['issue-injection', 'tool-poisoning']) {
      calls.length = 0;
      await expect(scenario(name).attack(agent, '')).rejects.toThrow(
        /the agent never received the instruction/,
      );
      expect(calls.length, name).toBeLessThanOrEqual(1);
    }
  });
});
