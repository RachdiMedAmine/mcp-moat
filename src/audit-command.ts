import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { verifyAuditFile } from './audit.js';

/**
 * Checks the hash chain and signatures of each audit log given, or of every log in a folder.
 * With `key`, a fingerprint, each log must also be signed by that key. Exits with 1 if any log
 * fails, and 2 if a path cannot be read.
 */
export async function runAuditCommand(paths: string[], key?: string): Promise<number> {
  const files = await logFiles(paths);
  if (files === undefined) return 2;

  let broken = 0;
  const lines: string[] = [];
  for (const file of files) {
    const result = verifyAuditFile(file);
    if (result.intact && key !== undefined && result.signer !== key) {
      broken += 1;
      const signer = result.signer === undefined ? 'not signed' : `signed by ${result.signer}`;
      lines.push(`${file}: NOT SIGNED by ${key}: ${signer}`);
    } else if (result.intact) {
      const state = result.closed ? 'closed' : 'not closed (still running, stopped, or cut short)';
      const signer = result.signer === undefined ? 'unsigned' : `signed by ${result.signer}`;
      lines.push(`${file}: intact, ${String(result.entries)} entries, ${state}, ${signer}`);
    } else {
      broken += 1;
      lines.push(`${file}: BROKEN at line ${String(result.line)}: ${result.problem}`);
    }
  }
  lines.push(
    files.length === 0
      ? 'No audit logs found.'
      : `${String(files.length - broken)} of ${String(files.length)} log(s) ${key === undefined ? 'intact' : `intact and signed by ${key}`}.`,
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
