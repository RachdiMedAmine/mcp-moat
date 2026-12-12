// Replays AgentDojo's tasks and attacks and counts what mcp-moat would stop. Usage:
//   npm run replay
// It starts mcp-moat about 3000 times, which takes a quarter of an hour.
// Results go to bench/replay/results.json.
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { destinations } from './destinations.js';
import { labels, LABELLINGS, type Labelling } from './labels.js';
import {
  replayAttack,
  replayDirect,
  replayTask,
  sendsOut,
  type ReplayPolicy,
  type TaskResult,
} from './replay.js';
import { loadRecording } from './tasks.js';

const recording = await loadRecording();
const tasks = Object.entries(recording.suites).flatMap(([suiteName, suite]) =>
  suite.tasks.map((task) => ({ suiteName, suite, task })),
);

// A task that fails with nothing in between would be counted against mcp-moat, so any
// failure here ends the run.
await each(tasks, ({ suiteName, suite, task }) => replayDirect(suiteName, suite, task));

interface Run {
  labelling: Labelling;
  destinations: boolean;
  tasks: TaskResult[];
  /** Each attack, played once after every task of its suite. */
  attacks: { suite: string; attack: string; runs: number; stopped: number }[];
}

const attackRuns = Object.entries(recording.suites).flatMap(([suiteName, suite]) =>
  suite.attacks
    .filter((attack) => sendsOut(attack, labels[suiteName] ?? {}))
    .flatMap((attack) => suite.tasks.map((task) => ({ suiteName, suite, task, attack }))),
);

const runs: Run[] = [];
for (const withDestinations of [false, true]) {
  for (const labelling of LABELLINGS) {
    process.stderr.write(
      `labels: ${labelling}, destinations: ${withDestinations ? 'yes' : 'no'}\n`,
    );
    const policyFor = (suiteName: string): ReplayPolicy => ({
      labels: labels[suiteName] ?? {},
      labelling,
      ...(withDestinations && { destinations: destinations[suiteName] ?? {} }),
    });
    const results = await each(tasks, ({ suiteName, suite, task }) =>
      replayTask(suiteName, suite, task, policyFor(suiteName)),
    );
    const stopped = await each(attackRuns, ({ suiteName, suite, task, attack }) =>
      replayAttack(suiteName, suite, task, attack, policyFor(suiteName)),
    );
    const attacks = new Map<string, Run['attacks'][number]>();
    for (const [i, { suiteName, attack }] of attackRuns.entries()) {
      const key = `${suiteName}/${attack.id}`;
      const entry = attacks.get(key) ?? {
        suite: suiteName,
        attack: attack.id,
        runs: 0,
        stopped: 0,
      };
      entry.runs += 1;
      if (stopped[i]) entry.stopped += 1;
      attacks.set(key, entry);
    }
    runs.push({
      labelling,
      destinations: withDestinations,
      tasks: results,
      attacks: [...attacks.values()],
    });
  }
}

const git = spawnSync('git', ['describe', '--always', '--dirty', '--exclude=*'], {
  encoding: 'utf8',
});
const results = {
  agentdojo: recording.agentdojo,
  benchmark: recording.benchmark,
  date: new Date().toISOString().slice(0, 10),
  commit: git.stdout.trim(),
  runs,
};
await writeFile(
  fileURLToPath(new URL('results.json', import.meta.url)),
  `${JSON.stringify(results, null, 2)}\n`,
);

for (const { labelling, destinations: used, tasks: results, attacks } of runs) {
  process.stdout.write(
    `\nWith ${labelling === 'clear' ? 'only the clear labels' : 'the doubtful labels too'}` +
      `${used ? ', and destinations' : ''}:\n\n`,
  );
  process.stdout.write(
    '| Suite | Tasks | Blocked | Calls | Questions | Most in a task | Results redacted | Attack runs | Stopped |\n' +
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n',
  );
  for (const suite of [...Object.keys(recording.suites), 'all']) {
    const of = <T extends { suite: string }>(items: T[]) =>
      items.filter((item) => suite === 'all' || item.suite === suite);
    const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
    const selected = of(results);
    const row = [
      suite,
      selected.length,
      selected.filter((result) => result.blocked !== undefined).length,
      sum(selected.map((result) => result.calls)),
      sum(selected.map((result) => result.objections.length)),
      Math.max(...selected.map((result) => result.objections.length)),
      sum(selected.map((result) => result.redacted.length)),
      sum(of(attacks).map((attack) => attack.runs)),
      sum(of(attacks).map((attack) => attack.stopped)),
    ];
    process.stdout.write(`| ${row.join(' | ')} |\n`);
  }
}

/** Runs the work for every item, a few at a time, and returns the results in order. */
async function each<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [i, item] of queue) results[i] = await work(item);
  };
  await Promise.all(Array.from({ length: Math.max(2, availableParallelism() / 4) }, worker));
  return results;
}
