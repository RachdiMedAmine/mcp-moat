// MCPMark's recorded agent runs, as judged by mcp-moat's packs (ADR 0030). Read from the
// recorded results when the site is built, so the page cannot say something the replay did not.
import { readFileSync } from 'node:fs';
import path from 'node:path';

interface Summary {
  runs: number;
  interrupted: number;
  questions: number;
  questionsPerRun: Record<'0' | '1' | '2' | '3-5' | '6+', number>;
}

interface Recorded {
  results: { setup: string; all: Summary }[];
}

export interface PackRow {
  setup: string;
  name: string;
  runs: number;
  interrupted: number;
  /** Questions in `ask` mode, per run that gets any. */
  questionsPerInterrupted: number;
  /** Runs that would get six questions or more. */
  sixOrMore: number;
}

const NAMES: [string, string][] = [
  ['github', 'GitHub'],
  ['github-remember', 'GitHub, once per destination'],
  ['github-own-repository', 'GitHub, own repository trusted'],
  ['github-public-repository', 'GitHub, public repository'],
  ['notion', 'Notion'],
  ['notion-remember', 'Notion, once per destination'],
  ['playwright', 'Playwright'],
  ['filesystem-writes', 'Files, writes allowed'],
];

export function readMcpmark(): { rows: PackRow[]; runs: number } {
  const file = path.join(process.cwd(), '..', 'bench', 'mcpmark', 'results.json');
  const { results } = JSON.parse(readFileSync(file, 'utf8')) as Recorded;
  const rows = NAMES.map(([setup, name]) => {
    const found = results.find((result) => result.setup === setup);
    if (!found) throw new Error(`bench/mcpmark/results.json has no setup ${setup}`);
    const { runs, interrupted, questions, questionsPerRun } = found.all;
    return {
      setup,
      name,
      runs,
      interrupted,
      questionsPerInterrupted: interrupted === 0 ? 0 : questions / interrupted,
      sixOrMore: questionsPerRun['6+'],
    };
  });
  // Each run is on one service; the variants replay the same runs.
  const runs = results
    .filter((result) => !result.setup.includes('-'))
    .reduce((total, result) => total + result.all.runs, 0);
  return { rows, runs };
}
