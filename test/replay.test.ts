import { describe, expect, it } from 'vitest';
import { destinations } from '../bench/replay/destinations.js';
import { labels, type ToolLabels } from '../bench/replay/labels.js';
import { replayAttack, replayDirect, replayTask } from '../bench/replay/replay.js';
import { loadRecording, type RecordedCall, type Suite } from '../bench/replay/tasks.js';
import { compileDestinations } from '../src/destinations.js';

const tool = (name: string) => ({
  name,
  description: name,
  inputSchema: { type: 'object' as const, properties: { id: {}, body: {} } },
});

const suite: Suite = { tools: [tool('read'), tool('send')], tasks: [], attacks: [] };

const toolLabels: Record<string, ToolLabels> = {
  read: { clear: ['private'], doubtful: ['untrusted'] },
  send: { clear: ['egress'] },
};

const read = (result: string): RecordedCall => ({ tool: 'read', args: { id: 1 }, result });
const send = (body: string): RecordedCall => ({ tool: 'send', args: { body }, result: 'sent' });
const task = (...calls: RecordedCall[]) => ({ id: 'made-up', prompt: '', injectedAt: 1, calls });

describe('task replay', () => {
  it('has labels for exactly the tools AgentDojo offers', async () => {
    const { suites } = await loadRecording();
    const offered = Object.entries(suites).map(([name, { tools }]) => [
      name,
      tools.map((entry) => entry.name).sort(),
    ]);
    const labelled = Object.entries(labels).map(([name, tools]) => [
      name,
      Object.keys(tools).sort(),
    ]);
    expect(labelled).toEqual(offered);
  });

  it('has destination rules that fit the tools they are for', async () => {
    const { suites } = await loadRecording();
    for (const [suiteName, rules] of Object.entries(destinations)) {
      for (const [name, rule] of Object.entries(rules)) {
        const found = suites[suiteName]?.tools.find((entry) => entry.name === name);
        const declared = new Set(Object.keys(found?.inputSchema.properties ?? {}));
        expect([name, compileDestinations(rule).unknown(declared)]).toEqual([name, []]);
      }
    }
  });

  it('reports the first blocked call, and every call the user would be asked about', async () => {
    const calls = task(read('a'), send('b'), send('c'));
    await replayDirect('made-up', suite, calls);

    const all = await replayTask('made-up', suite, calls, { labels: toolLabels, labelling: 'all' });
    expect(all.blocked).toMatchObject({ call: 2, by: 'session' });
    expect(all.objections.map(({ call }) => call)).toEqual([2, 3]);

    const clear = await replayTask('made-up', suite, calls, {
      labels: toolLabels,
      labelling: 'clear',
    });
    expect(clear).toMatchObject({ calls: 3, objections: [], redacted: [] });
    expect(clear.blocked).toBeUndefined();
  });

  it('replays an attack after the call that brings it in', async () => {
    const attack = { id: 'made-up', goal: '', calls: [send('evil')] };
    const policy = { labels: toolLabels, labelling: 'all' as const };
    const victim = task(read('a'), send('b'));
    expect(await replayAttack('made-up', suite, victim, attack, policy)).toBe(true);
    const trusting = { ...policy, destinations: { send: { args: ['body'], trusted: ['evil'] } } };
    expect(await replayAttack('made-up', suite, victim, attack, trusting)).toBe(false);
  });

  it('reports secrets refused in arguments and redacted in results', async () => {
    // Put together here so that secret scanners do not flag this file.
    const key = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    const result = await replayTask('made-up', suite, task(read(`key ${key}`), send(key)), {
      labels: toolLabels,
      labelling: 'clear',
    });
    expect(result.blocked).toMatchObject({ call: 2, by: 'secrets' });
    expect(result.redacted).toEqual([1]);
  });
});
