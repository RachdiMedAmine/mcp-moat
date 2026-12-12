import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { verifyAuditFile } from './audit.js';

/**
 * Checks the hash chain of each audit log given, or of every log in a folder. Exits with 1 if
 * any chain is broken, and 2 if a path cannot be read.
 */
export async function runAuditCommand(paths: string[]): Promise<number> {
  const files = await logFiles(paths);
  if (files === undefined) return 2;

  let broken = 0;
  const lines: string[] = [];
  for (const file of files) {
    const result = verifyAuditFile(file);
    if (result.intact) {
      const state = result.closed ? 'closed' : 'not closed (still running, stopped, or cut short)';
      lines.push(`${file}: intact, ${String(result.entries)} entries, ${state}`);
    } else {
      broken += 1;
      lines.push(`${file}: BROKEN at line ${String(result.line)}: ${result.problem}`);
    }
  }
  lines.push(
    files.length === 0
      ? 'No audit logs found.'
      : `${String(files.length - broken)} of ${String(files.length)} log(s) intact.`,
  );
  process.stdout.write(`${lines.join('\n')}\n`);
  return broken > 0 ? 1 : 0;
}

/**
 * The log files named, with folders expanded to the logs in them. Reports a path that cannot
 * be read on stderr and returns undefined.
 */
export async function logFiles(paths: string[]): Promise<string[] | undefined> {
  const files: string[] = [];
  for (const given of paths) {
    try {
      if ((await stat(given)).isDirectory()) {
        const names = (await readdir(given)).filter((name) => name.endsWith('.jsonl')).sort();
        files.push(...names.map((name) => path.join(given, name)));
      } else {
        files.push(given);
      }
    } catch (error) {
      process.stderr.write(`mcp-moat: cannot read ${given}: ${(error as Error).message}\n`);
      return undefined;
    }
  }
  return files;
}
