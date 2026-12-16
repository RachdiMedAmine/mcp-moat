/**
 * Places where writing a file can run code or change what an agent is allowed to do (ADR 0026).
 * A write tool's path rule does not reach them through a wildcard: the pattern has to name the
 * place itself.
 *
 * Each entry is a sequence of path segments that may appear anywhere in a path, so `.git`
 * covers `/work/app/.git/hooks/pre-commit` and `.github/workflows` covers every workflow file.
 * Segments are compared without regard to case, because Windows and macOS file systems usually
 * ignore it.
 */
const PROTECTED: readonly (readonly string[])[] = [
  // Git runs hooks, and its config can name programs to run (core.hooksPath, core.fsmonitor).
  ['.git'],
  ['.gitconfig'],
  ['.husky'],
  ['.pre-commit-config.yaml'],
  // CI runs workflows and actions with the repository's secrets.
  ['.github', 'workflows'],
  ['.github', 'actions'],
  // Agent settings, the MCP servers they start, and the instructions they read on every start.
  ['.claude'],
  ['.claude.json'],
  ['.mcp.json'],
  ['CLAUDE.md'],
  ['CLAUDE.local.md'],
  ['AGENTS.md'],
  ['GEMINI.md'],
  ['.codex'],
  ['.gemini'],
  ['.cursor'],
  ['.cursorrules'],
  ['.windsurf'],
  ['.windsurfrules'],
  ['.clinerules'],
  ['.continue'],
  // Editors run tasks when a folder opens, and dev containers run commands when they start.
  ['.vscode'],
  ['.idea'],
  ['.zed'],
  ['.devcontainer'],
  // Shells and tools that run what these files say when they start or enter a folder.
  ['.bashrc'],
  ['.bash_profile'],
  ['.bash_login'],
  ['.profile'],
  ['.zshrc'],
  ['.zshenv'],
  ['.zprofile'],
  ['.zlogin'],
  ['.envrc'],
  ['.npmrc'],
  ['.yarnrc.yml'],
  ['Microsoft.PowerShell_profile.ps1'],
  ['profile.ps1'],
  // Keys, cloud credentials that can name a program to run, and programs started at login.
  ['.ssh'],
  ['.aws'],
  ['.gnupg'],
  ['.config', 'autostart'],
  ['.config', 'systemd'],
  ['Library', 'LaunchAgents'],
  ['Start Menu', 'Programs', 'Startup'],
];

const segmentsOf = (posixPath: string) =>
  posixPath
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => segment.toLowerCase());

function contains(segments: readonly string[], place: readonly string[]): boolean {
  const wanted = place.map((segment) => segment.toLowerCase());
  for (let start = 0; start + wanted.length <= segments.length; start += 1) {
    if (wanted.every((segment, offset) => segments[start + offset] === segment)) return true;
  }
  return false;
}

/**
 * The first protected place in `target` that `pattern` does not name, written as it appears in
 * the list (`.git`, `.github/workflows`), or `undefined` when the write may go ahead. Both are
 * absolute paths with forward slashes.
 */
export function protectedPlace(target: string, pattern: string): string | undefined {
  const targetSegments = segmentsOf(target);
  const patternSegments = segmentsOf(pattern);
  const place = PROTECTED.find(
    (candidate) => contains(targetSegments, candidate) && !contains(patternSegments, candidate),
  );
  return place?.join('/');
}

const WRITE_WORDS = new Set([
  'write',
  'edit',
  'create',
  'append',
  'move',
  'copy',
  'rename',
  'delete',
  'remove',
  'save',
  'put',
  'upload',
  'mkdir',
  'patch',
  'update',
  'insert',
  'replace',
]);

/**
 * Whether a tool's name says it writes: `write_file`, `editFile`, `create-directory`. A config
 * can say otherwise with `writes: true` or `writes: false` on the tool.
 */
export function soundsLikeWrite(tool: string): boolean {
  const words = tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/);
  return words.some((word) => WRITE_WORDS.has(word));
}
