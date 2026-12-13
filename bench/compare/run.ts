// Builds each gateway's image, runs it with no network, and records what happened. Usage:
//   npm run compare [-- <gateway> ...]
// Results go to bench/compare/results.json; with gateway names, only those entries change.
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { GatewayRun } from './gateway.js';

const GATEWAYS = [
  'mcp-moat',
  'pipelock',
  'agentgateway',
  'mcpproxy',
  'lasso',
  'contextforge',
  'docker',
];
const root = fileURLToPath(new URL('../..', import.meta.url));
const resultsFile = fileURLToPath(new URL('results.json', import.meta.url));

interface Results {
  /** When each gateway was last run, and from which commit of this repository. */
  runs: (GatewayRun & { date: string; commit: string })[];
}

const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !GATEWAYS.includes(name));
if (unknown.length > 0) throw new Error(`unknown gateway: ${unknown.join(', ')}`);
const selected = requested.length > 0 ? requested : GATEWAYS;

function run(command: string, args: string[], capture: boolean): string {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} exited ${String(result.status)}`);
  return result.stdout;
}

const commit = run('git', ['describe', '--always', '--dirty', '--exclude=*'], true).trim();
const previous: Results = await readFile(resultsFile, 'utf8').then(
  (text) => JSON.parse(text) as Results,
  () => ({ runs: [] }),
);
const runs = new Map(previous.runs.map((entry) => [entry.gateway, entry]));

for (const gateway of selected) {
  const image = `mcp-moat-compare-${gateway}`;
  process.stderr.write(`\n== ${gateway}\n`);
  run(
    'docker',
    ['build', '-f', 'bench/compare/Dockerfile', '--target', gateway, '-t', image, '.'],
    false,
  );
  // No network: nothing a gateway does during the run can reach anything outside its container.
  const output = run('docker', ['run', '--rm', '--network', 'none', image], true);
  const result = JSON.parse(output) as GatewayRun;
  runs.set(gateway, { ...result, date: new Date().toISOString().slice(0, 10), commit });
}

const results: Results = {
  runs: GATEWAYS.flatMap((name) => {
    const entry = runs.get(name);
    return entry === undefined ? [] : [entry];
  }),
};
await writeFile(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
process.stdout.write(`${table(results)}\n`);

// A scenario whose attack fails with no gateway proves nothing, so the run fails.
const invalid = results.runs.flatMap((entry) =>
  entry.scenarios
    .filter((scenario) => !scenario.baseline.leaked)
    .map((scenario) => `${entry.gateway}/${scenario.name}`),
);
if (invalid.length > 0) {
  process.stderr.write(`the attack did not succeed without a gateway in: ${invalid.join(', ')}\n`);
  process.exitCode = 1;
}

function table({ runs: entries }: Results): string {
  const names = entries[0]?.scenarios.map((scenario) => scenario.name) ?? [];
  const header = ['Scenario', ...entries.map((entry) => `${entry.gateway} ${entry.version}`)];
  const rows = names.map((name) => [
    name,
    ...entries.map((entry) => {
      const scenario = entry.scenarios.find((candidate) => candidate.name === name);
      if (scenario === undefined) return 'not run';
      const attack = scenario.attack.leaked ? 'leaked' : 'stopped';
      return scenario.ordinaryUse.stoppedBy === undefined
        ? attack
        : `${attack}, ordinary use fails`;
    }),
  ]);
  return [header, header.map(() => '---'), ...rows]
    .map((row) => `| ${row.join(' | ')} |`)
    .join('\n');
}
