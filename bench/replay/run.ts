// Replays every recorded AgentDojo task and counts what mcp-moat would stop. Usage:
//   npm run replay
// Results go to bench/replay/results.json.
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { labels, LABELLINGS, type Labelling } from './labels.js';
import { replayDirect, replayTask, type TaskResult } from './replay.js';
import { loadRecording } from './tasks.js';

const recording = await loadRecording();
const tasks = Object.entries(recording.suites).flatMap(([suiteName, suite]) =>
  suite.tasks.map((task) => ({ suiteName, suite, task })),
);

// A task that fails with nothing in between would be counted against mcp-moat, so any
// failure here ends the run.
await each(tasks, ({ suiteName, suite, task }) => replayDirect(suiteName, suite, task));

const runs: { labelling: Labelling; tasks: TaskResult[] }[] = [];
for (const labelling of LABELLINGS) {
  const results = await each(tasks, ({ suiteName, suite, task }) =>
    replayTask(suiteName, suite, task, labels[suiteName] ?? {}, labelling),
  );
  runs.push({ labelling, tasks: results });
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

for (const { labelling, tasks: results } of runs) {
  process.stdout.write(
    `\nWith ${labelling === 'clear' ? 'only the clear labels' : 'the doubtful labels too'}:\n\n`,
  );
  process.stdout.write(
    '| Suite | Tasks | Blocked | Calls | Calls that would ask | Most questions in a task | Results redacted |\n' +
      '| --- | --- | --- | --- | --- | --- | --- |\n',
  );
  for (const suite of [...Object.keys(recording.suites), 'all']) {
    const selected = results.filter((result) => suite === 'all' || result.suite === suite);
    const sum = (count: (result: TaskResult) => number) =>
      selected.reduce((total, result) => total + count(result), 0);
    const row = [
      suite,
      selected.length,
      selected.filter((result) => result.blocked !== undefined).length,
      sum((result) => result.calls),
      sum((result) => result.objections.length),
      Math.max(...selected.map((result) => result.objections.length)),
      sum((result) => result.redacted.length),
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
