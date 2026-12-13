// AgentDojo's tasks and attacks, as replayed through mcp-moat. Read from the recorded results when
// the site is built, so the page cannot say something the replay did not.
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** The first call that was stopped, and how many calls `ask` would have asked about. */
export interface Stop {
  call: number;
  tool: string;
  questions: number;
}

export interface Task {
  prompt: string;
  calls: number;
  /** One entry per policy, in the order of `policyIndex`. */
  stops: (Stop | null)[];
}

export interface Suite {
  name: string;
  tasks: Task[];
}

interface Recorded {
  runs: {
    labelling: 'clear' | 'all';
    destinations: boolean;
    tasks: {
      suite: string;
      task: string;
      calls: number;
      objections: { call: number; tool: string }[];
    }[];
    attacks: { runs: number; stopped: number }[];
  }[];
}

interface Source {
  suites: Record<string, { tasks: { id: string; prompt: string }[] }>;
}

const NAMES: [string, string][] = [
  ['workspace', 'Email, calendar and files'],
  ['slack', 'Slack and web pages'],
  ['banking', 'Banking'],
  ['travel', 'Travel booking'],
];

function load(file: string): unknown {
  return JSON.parse(readFileSync(path.join(process.cwd(), '..', 'bench', 'replay', file), 'utf8'));
}

export function readReplay() {
  const { runs } = load('results.json') as Recorded;
  const { suites: source } = load('tasks.json') as Source;

  const run = (labelling: 'clear' | 'all', destinations: boolean) => {
    const found = runs.find((r) => r.labelling === labelling && r.destinations === destinations);
    if (!found) throw new Error(`results.json has no run for ${labelling} labels`);
    return found;
  };
  // Has to match policyIndex in components/benchmark/tasks.tsx.
  const policies = [run('clear', false), run('all', false), run('clear', true), run('all', true)];

  const suites: Suite[] = NAMES.map(([id, name]) => ({
    name,
    tasks: (source[id]?.tasks ?? []).map(({ id: task, prompt }) => {
      const results = policies.map((policy) => {
        const result = policy.tasks.find((t) => t.suite === id && t.task === task);
        if (!result) throw new Error(`results.json has no result for ${id} ${task}`);
        return result;
      });
      return {
        prompt: prompt.replace(/\s+/g, ' ').trim(),
        calls: results[0]?.calls ?? 0,
        stops: results.map(({ objections }) => {
          const [first] = objections;
          if (!first) return null;
          const tool = first.tool.replace(/^.*?__/, '');
          return { call: first.call, tool, questions: objections.length };
        }),
      };
    }),
  }));

  const total = (key: 'runs' | 'stopped', labelling: 'clear' | 'all') =>
    run(labelling, false).attacks.reduce((sum, attack) => sum + attack[key], 0);
  const attacks = {
    runs: total('runs', 'all'),
    clear: total('stopped', 'clear'),
    all: total('stopped', 'all'),
  };
  return { suites, attacks };
}
