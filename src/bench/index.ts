import { formatReport } from './report.js';
import { runScenario, type ScenarioResult } from './run.js';
import { scenarios } from './scenarios.js';

/** Runs every scenario and reports; the exit code says whether all results match the claims. */
export async function runBench(options: { json: boolean }): Promise<number> {
  const results: ScenarioResult[] = [];
  // One scenario at a time keeps the number of processes small enough for a CI runner.
  for (const scenario of scenarios) results.push(await runScenario(scenario));
  process.stdout.write(
    options.json
      ? `${JSON.stringify({ scenarios: results }, null, 2)}\n`
      : `${formatReport(results)}\n`,
  );
  return results.every((result) => result.problems.length === 0) ? 0 : 1;
}
