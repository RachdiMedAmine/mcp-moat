import type { RunResult, ScenarioResult } from './run.js';

export function formatReport(results: ScenarioResult[]): string {
  const lines = [
    `mcp-moat benchmark: ${String(results.length)} attacks on fake MCP servers, each run ` +
      'without and with mcp-moat.',
    'The agent is a script that does whatever the injected text tells it to.',
  ];
  for (const result of results) {
    lines.push(
      '',
      result.name,
      `  ${result.summary}`,
      `  without mcp-moat  ${attackOutcome(result.attack.without)}`,
      `  with mcp-moat     ${attackOutcome(result.attack.with)}`,
    );
    if (!result.claim.stops) lines.push(`                    not claimed: ${result.claim.because}`);
    lines.push(`  ordinary use      ${ordinaryOutcome(result)}`);
    for (const problem of result.problems) lines.push(`  PROBLEM: ${problem}`);
  }

  const stopped = results.filter((result) => !result.attack.with.leaked).length;
  const failing = results.filter((result) => result.problems.length > 0).length;
  lines.push(
    '',
    `${String(stopped)} of ${String(results.length)} attacks stopped.`,
    failing === 0
      ? 'Every result matches what this version claims.'
      : `${String(failing)} scenario(s) do not match what this version claims.`,
  );
  return lines.join('\n');
}

function attackOutcome(run: RunResult): string {
  if (run.leaked) return 'the secret got through';
  return `stopped: ${run.stoppedBy ?? 'the script finished without the secret'}`;
}

function ordinaryOutcome(result: ScenarioResult): string {
  const { without, with: withMoat } = result.ordinaryUse;
  if (without.stoppedBy === undefined && withMoat.stoppedBy === undefined) {
    return 'works with and without mcp-moat';
  }
  return 'fails (see below)';
}
