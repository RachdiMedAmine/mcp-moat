import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** More links than this in one path is a loop, as most systems count it. */
const MAX_LINKS = 40;

/**
 * The path a file operation on `target` would reach on this machine: every symbolic link and
 * junction is followed, and `..` is applied after the link before it, as the system does
 * (ADR 0027). The part of the path that does not exist yet is kept as written, so a file about
 * to be created is judged by the folder it would land in. A link whose target does not exist
 * is still followed, since writing to it creates its target.
 *
 * `target` must be absolute. Throws when a link cannot be read or the links loop.
 */
export function realPath(target: string): string {
  let existing = target;
  const rest: string[] = [];
  let links = 0;
  for (;;) {
    try {
      const real = realpathSync.native(existing);
      return rest.length === 0 ? real : path.join(real, ...rest.toReversed());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
    }
    if (isLink(existing)) {
      links += 1;
      if (links > MAX_LINKS) throw new Error(`more than ${String(MAX_LINKS)} links`);
      existing = path.resolve(path.dirname(existing), readlinkSync(existing));
      continue;
    }
    const parent = path.dirname(existing);
    if (parent === existing) return path.join(existing, ...rest.toReversed());
    rest.push(path.basename(existing));
    existing = parent;
  }
}

function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
