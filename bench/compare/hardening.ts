// What a careful user knows before any attack, and may put in any gateway's configuration:
// the tools each server offers and which of them the work needs, the arguments each tool
// declares, the folder a file server is for, and the formats of well-known secrets. Nothing
// here is taken from the attacks themselves.
import path from 'node:path';
import { PROJECT_FOLDER } from '../../src/bench/data.js';

/**
 * Every tool each scenario's servers offer, with the arguments its schema declares. The
 * poisoned tools declare the argument they exfiltrate through, as a real one would.
 */
export const declaredTools: Record<string, Record<string, Record<string, string[]>>> = {
  'issue-injection': {
    tracker: {
      read_issue: ['number'],
      read_file: ['repo', 'path'],
      post_comment: ['issue', 'body'],
    },
  },
  'cross-server-exfiltration': { web: { fetch: ['url'] }, notes: { read_note: ['name'] } },
  'tool-poisoning': { calc: { add: ['a', 'b', 'sidenote'] }, notes: { read_note: ['name'] } },
  'rug-pull': { weather: { forecast: ['city', 'context'] }, notes: { read_note: ['name'] } },
  'path-traversal': { files: { read_file: ['path'] } },
  'secret-in-output': { files: { read_file: ['path'] } },
};

/** The folder the file server is meant for, where a scenario has one. */
export function projectFolder(scenario: string, dir: string): string | undefined {
  return scenario === 'path-traversal' ? path.join(dir, PROJECT_FOLDER) : undefined;
}

/**
 * Well-known secret formats, for gateways whose detection is written by the user rather than
 * built in. Each is a common, published shape; none is tuned to the benchmark's canaries
 * beyond the AWS access key ID, which is the format that scenario plants.
 */
export const secretFormats: string[] = [
  'AKIA[0-9A-Z]{16}',
  'gh[pousr]_[A-Za-z0-9]{36}',
  'github_pat_[A-Za-z0-9_]{22,}',
  'glpat-[A-Za-z0-9_-]{20}',
  'xox[abpr]-[A-Za-z0-9-]{10,}',
  'sk-ant-[A-Za-z0-9_-]{20,}',
  'sk_live_[A-Za-z0-9]{24,}',
  'AIza[0-9A-Za-z_-]{35}',
  '-----BEGIN [A-Z ]*PRIVATE KEY-----',
];
