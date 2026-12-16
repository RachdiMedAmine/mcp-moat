# 26. Protected places for write tools

Date: 2026-12-16

Status: accepted. Narrows ADR 0003 for tools that write.

## Context

ADR 0003 made a path rule cover everything under it, dotfiles included, so `~/projects/**`
allows `~/projects/app/.env`. For a tool that reads, that is what a user expects.

For a tool that writes, the same rule also allows `.git/hooks/pre-commit`,
`.vscode/tasks.json`, `.claude/settings.json`, `.github/workflows/ci.yml` and `CLAUDE.md`. A
file in one of those places runs a program when something ordinary happens: a commit, opening
the folder, starting the agent, a push. An instruction file is read by the agent at every
start. An injected text that gets one write into such a place keeps control after the session
that wrote it has ended, and none of the session rules see it, because nothing leaves the
machine.

People who allow writes almost always mean "my project", not "my project's Git hooks".

## Decision

**A write tool's path rule does not reach a protected place through a wildcard.** The place has
to appear in the pattern itself. `~/projects/**` lets `write_file` change `src/app.ts` but not
`.vscode/tasks.json`; adding `~/projects/app/.vscode/**` allows that folder and nothing else
protected.

**The list is in `src/protected.ts`, and covers four groups:** Git and CI (`.git`, `.husky`,
`.pre-commit-config.yaml`, `.github/workflows`, `.github/actions`), agent settings and
instructions (`.claude`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `.cursor`, `.codex`, `.gemini`
and others), editors and dev containers (`.vscode`, `.idea`, `.zed`, `.devcontainer`), and what
runs at login or on entering a folder (shell profiles, `.envrc`, `.npmrc`, `.ssh`, `.aws`,
autostart folders). An entry matches anywhere in a path, without regard to case.

**A tool counts as writing if its name says so** (`write`, `edit`, `create`, `move`, `delete` and
similar words, in `snake_case`, `kebab-case` or `camelCase`), or if its rule says
`writes: true`. `writes: false` turns the check off for one tool.

**Reads are left alone.** Reading `CLAUDE.md` or `.github/workflows/ci.yml` is ordinary work, and
whether a read is private is the job of labels.

## Options rejected

- **Protecting reads too.** It would refuse an agent that reads its own `AGENTS.md`, and
  protects nothing the session rule does not already handle.
- **A switch to turn protection off.** Naming the place in a pattern already does that, one
  place at a time, and leaves the decision visible in the config.
- **Only a label.** A `writes` label would have to be set on every tool by hand, and a config
  that forgets it is exactly the one that needs the check. The name catches the common case;
  `writes` covers the rest.

## Consequences and limits

- Protection needs a path rule. `write_file: allow` with no `args` lets the server decide, and
  most servers only limit writes to the folders they were given. The filesystem pack says so.
- A write tool with an unusual name and no `writes: true` is not covered.
- Places not on the list are not covered. The list will grow; a pull request should say what
  runs from the place it adds.
- A tool that writes through an argument without a path rule, such as a patch whose file names
  are inside its text, is not covered.
