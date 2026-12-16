// Replays MCPMark's recorded agent runs through mcp-moat's policy packs and counts how often
// ordinary work would be interrupted (ADR 0030). Usage:
//   npm run replay:mcpmark
// Judging the 9,000 runs takes about a minute; checking a sample against the real gateway
// takes a few more. Results go to bench/mcpmark/results.json.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { readAuditLog } from '../../src/audit.js';
import { compileDestinations } from '../../src/destinations.js';
import { GatewayAgent } from '../../src/bench/agent.js';
import { node } from '../../src/bench/run.js';
import { renderConfig, trustRepositories } from '../../src/init-command.js';
import { judge, type Judged, type PolicyKind, type Run, type Setup } from './judge.js';
import { currentName } from './renames.js';
import { repositoryOf, setups, writesYaml } from './setups.js';

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const recording = JSON.parse(gunzipSync(await readFile(here('runs.json.gz'))).toString('utf8')) as {
  source: string;
  revision: string;
  runs: Run[];
};
for (const run of recording.runs) {
  for (const call of run.calls) call.name = currentName(run.service, call.name);
}

interface Summary {
  runs: number;
  calls: number;
  /** Runs `block` mode would end early. */
  interrupted: number;
  /** Questions `ask` mode puts, in all. */
  questions: number;
  /** How many runs get 0, 1, 2, 3 to 5, and 6 or more questions. */
  questionsPerRun: Record<'0' | '1' | '2' | '3-5' | '6+', number>;
  mostQuestions: number;
  /** Runs with at least one objection from the secret check. */
  secrets: number;
  /** Runs with at least one call refused by the pack's rules, by why. */
  refused: Record<PolicyKind, number>;
}

function summarise(judged: Judged[]): Summary {
  const bucket = (n: number) => (n <= 2 ? String(n) : n <= 5 ? '3-5' : '6+') as '0' | '1' | '2';
  const questionsPerRun = { '0': 0, '1': 0, '2': 0, '3-5': 0, '6+': 0 };
  const refused = { unlisted: 0, denied: 0, protected: 0, argument: 0 };
  for (const { objections, refusals } of judged) {
    questionsPerRun[bucket(objections.length)] += 1;
    for (const kind of new Set(refusals.map((refusal) => refusal.kind))) refused[kind] += 1;
  }
  return {
    runs: judged.length,
    calls: judged.reduce((total, run) => total + run.calls, 0),
    interrupted: judged.filter((run) => run.objections.length > 0).length,
    questions: judged.reduce((total, run) => total + run.objections.length, 0),
    questionsPerRun,
    mostQuestions: Math.max(0, ...judged.map((run) => run.objections.length)),
    secrets: judged.filter((run) => run.objections.some((o) => o.by === 'secrets')).length,
    refused,
  };
}

/** The tools a pack does not list that runs called most, with how many runs called each. */
function unlistedTools(judged: Judged[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const run of judged) {
    const tools = new Set(run.refusals.filter((r) => r.kind === 'unlisted').map((r) => r.tool));
    // Some names are a model's garbled output, with the rest of its message inside.
    for (const tool of tools) {
      const name = tool.length > 60 ? `${tool.slice(0, 60)}…` : tool;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}

const results = [];
for (const setup of await setups()) {
  const runs = recording.runs.filter((run) => run.service === setup.service);
  const judged = runs.map((run) =>
    judge(run, setup.server(run), {
      ...(setup.answer === undefined ? {} : { answer: setup.answer }),
      ...(setup.visibility === undefined ? {} : { visibility: setup.visibility(run) }),
    }),
  );
  const succeeded = judged.filter((_, i) => runs[i]?.success === true);
  const models = [...new Set(runs.map((run) => run.model))].sort();
  results.push({
    setup: setup.name,
    describe: setup.describe,
    all: summarise(judged),
    succeeded: summarise(succeeded),
    byModel: Object.fromEntries(
      models.map((model) => [model, summarise(judged.filter((_, i) => runs[i]?.model === model))]),
    ),
    unlistedTools: unlistedTools(judged),
  });
}

// The judging above runs mcp-moat's code in this process. A sample of runs goes through the
// real gateway too, and any difference ends the run.
const checked = await checkAgainstGateway(await setups(), 6);

const git = spawnSync('git', ['describe', '--always', '--dirty', '--exclude=*'], {
  encoding: 'utf8',
});
await writeFile(
  here('results.json'),
  `${JSON.stringify(
    {
      source: recording.source,
      revision: recording.revision,
      date: new Date().toISOString().slice(0, 10),
      commit: git.stdout.trim(),
      checkedAgainstGateway: checked,
      results,
    },
    null,
    2,
  )}\n`,
);

const percent = (part: number, whole: number) =>
  whole === 0 ? '-' : `${String(Math.round((100 * part) / whole))}%`;
process.stdout.write(
  '| Setup | Runs | Interrupted | Questions | Per run: 0 / 1 / 2 / 3-5 / 6+ | Most | Refused by the pack |\n' +
    '| --- | --- | --- | --- | --- | --- | --- |\n',
);
for (const { setup, all } of results) {
  const per = Object.values(all.questionsPerRun).join(' / ');
  const refused = Object.entries(all.refused)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${kind} ${String(n)}`)
    .join(', ');
  process.stdout.write(
    `| ${setup} | ${String(all.runs)} | ${String(all.interrupted)} (${percent(all.interrupted, all.runs)}) | ` +
      `${String(all.questions)} | ${per} | ${String(all.mostQuestions)} | ${refused || '-'} |\n`,
  );
}
process.stdout.write(`\n${String(checked)} runs matched the real gateway.\n`);

/**
 * Plays `perSetup` runs of each setup that needs no per-run config through mcp-moat's gateway,
 * and compares its audit log with the judgement made here. Throws on the first difference.
 */
async function checkAgainstGateway(all: Setup[], perSetup: number): Promise<number> {
  let count = 0;
  // A user's answers, and GitHub's, cannot be played through the gateway here; the gateway's
  // own tests cover both (ADR 0032, ADR 0033).
  for (const setup of all.filter((s) => s.answer === undefined && s.visibility === undefined)) {
    const runs = recording.runs.filter((run) => run.service === setup.service);
    // Every so many runs, so that the sample spreads over models and tasks.
    const step = Math.max(1, Math.floor(runs.length / perSetup));
    for (let i = 0; i < runs.length && i / step < perSetup; i += step) {
      const run = runs[i];
      if (run === undefined) continue;
      const expected = judge(run, setup.server(run));
      const actual = await throughGateway(setup, run);
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const calls = (items: { call: number }[]) => items.map((item) => item.call);
      if (
        !same(calls(expected.refusals), actual.refused) ||
        !same(calls(expected.objections), actual.objected)
      ) {
        throw new Error(
          `${setup.name} ${run.model}/${run.run}/${run.task}: judged ${JSON.stringify(expected)}, ` +
            `gateway ${JSON.stringify(actual)}`,
        );
      }
      count += 1;
    }
  }
  return count;
}

async function throughGateway(
  setup: Setup,
  run: Run,
): Promise<{ refused: number[]; objected: number[] }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'moat-mcpmark-'));
  try {
    const callsFile = path.join(dir, 'calls.json');
    // A real server declares every argument the pack's destination rule names, used or not,
    // and the judge assumes so too (judge.ts). The stand-in server is told to declare them.
    const declare = Object.fromEntries(
      Object.entries(setup.server(run).tools).flatMap(([tool, rule]) =>
        typeof rule === 'object' && rule.to
          ? [[tool, compileDestinations(rule.to).unknown(new Set())]]
          : [],
      ),
    );
    await writeFile(callsFile, JSON.stringify({ calls: run.calls, declare }));
    const command = [process.execPath, '--import', 'tsx', here('server.ts'), callsFile];
    let yaml =
      setup.name === 'filesystem-writes'
        ? await writesYaml()
        : await renderConfig([setup.service], '/work');
    const repository = repositoryOf(run);
    if (setup.name === 'github-own-repository' && repository !== undefined) {
      yaml = trustRepositories(yaml, [repository]);
    }
    yaml = yaml
      .replace('trifecta: ask', 'trifecta: log')
      .replace('\nservers:\n', '\nredaction:\n  arguments: log\n\nservers:\n')
      .replace(/^ {4}command:[^]*?(?=^ {4}[a-z]+:)/m, `    command: ${JSON.stringify(command)}\n`)
      .replace(/^ {4}env: .*\n/m, '');
    const config = path.join(dir, 'moat.yaml');
    await writeFile(config, yaml);
    const agent = await GatewayAgent.start(node(here('../../src/cli.ts'), ['--config', config]));
    try {
      await agent.tools(setup.service);
      for (const { name, args } of run.calls) await agent.call(setup.service, name, args);
    } finally {
      await agent.close();
    }
    const [file] = await readdir(path.join(dir, 'moat.audit'));
    if (file === undefined) throw new Error('mcp-moat wrote no audit log');
    const { entries } = readAuditLog(await readFile(path.join(dir, 'moat.audit', file), 'utf8'));
    const refused: number[] = [];
    const objected: number[] = [];
    for (const [i, entry] of entries.filter(({ event }) => event === 'call').entries()) {
      if (entry.decision === 'refused' && entry.by === 'policy') refused.push(i + 1);
      else if (entry.by === 'session' || entry.by === 'secrets') objected.push(i + 1);
    }
    return { refused, objected };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
