# 31. What `init` offers: a trusted repository, and writes in the folder

Date: 2026-12-16

Status: accepted.

## Context

The MCPMark replay (ADR 0030) found that the GitHub pack asks in 54% of recorded agent runs, and
in 63% of those that solved their task. Nearly every GitHub task reads the repository and then
writes to it, and reading counts as untrusted and private because one tool reads public and
private repositories alike. Trusting the repository the run works in took the share to 4%, and to
0.4% of the runs that succeeded.

The pack already allowed this (ADR 0018), but only by editing twenty rules by hand, with the
example in a comment. Few people would do it, and the ones who did could trust the wrong thing:
the published GitHub attack worked by writing private data into a public repository, and a
pattern such as `me/*` trusts every public repository of the user's.

## Decision

`mcp-moat init --trust owner/repo github` adds the repository to the `trusted` list of every
rule in the GitHub pack whose destination is a repository, and says so in a comment above them.
The option can be given more than once.

- **One repository, by its full name.** A pattern is refused, because it would cover public
  repositories too.
- **A public repository is refused.** `init` asks GitHub's API about the repository without a
  token, so it sees what a stranger sees: 200 for a public repository, 404 for one that is
  private, internal or not there. If GitHub cannot be reached or answers anything else, `init`
  refuses and writes nothing: a trust it could not check is not written.
- **A question at the terminal.** When `init` runs at a terminal with the github pack and no
  `--trust`, and the current folder's `origin` remote is a GitHub repository that GitHub does
  not show as public, `init` asks whether to trust it. Enter means yes: the person is setting up
  their own folder, and the check has already ruled out a public repository. Run without a
  terminal, by a script or an agent, `init` asks nothing and trusts nothing; it prints the
  command instead.
- **The replay uses the same code.** The MCPMark setup for a trusted repository is built by the
  function `init` uses, and samples of it are played through the real gateway.

**Writes in the folder.** The filesystem pack is read only, and on MCPMark's file tasks every run
that succeeded needed to write. `--write` allows the pack's six write tools in the `--folder`
by a path rule, so protected places in it (`.git`, `.vscode`, `CLAUDE.md` and the rest, ADR 0026)
stay refused. At a terminal, `init` asks, again with Enter meaning yes. In Docker, the folder is
then mounted writable. A folder whose path holds characters that a pattern reads specially is
refused, since the rule could then cover other folders.

## Rejected

- **Trusting the repository without asking** when it is private. A private repository can have
  outside collaborators, and the user may want questions anyway.
- **No for an answer by default.** A question that most people answer by pressing Enter would
  leave the default where it was, which is what this decision is meant to change. The questions
  come once, at setup, with the repository's name or the folder in them; ADR 0025's rule, that
  Enter never lets a call out, is about questions while an agent runs.
- **Asking GitHub with the user's token**, which could tell a private repository from a missing
  one. `init` would then read a secret it does not otherwise need, and the token is often not in
  the environment where `init` runs.
- **Trusting any repository GitHub shows as not public, at run time.** ADR 0033 asks GitHub at run
  time about reads, where a wrong answer only costs a question. For a destination a wrong answer
  lets data out, and "not public" also covers a name that does not exist yet. So a trusted
  destination is a decision the user writes down; the comment says to remove the repository if
  it becomes public.

## Consequences

- GitHub answers a stranger the same way for a private repository and a name that does not
  exist, so a misspelt name is trusted. `init` says to check the spelling. A name under another
  owner that does not exist yet could later be created as a public repository by that owner.
- A repository made public after `init` stays trusted until the user removes it. The comment in
  the config says so.
- Names on GitHub ignore case, but trusted names are matched exactly, so a call that spells the
  repository differently is asked about. That costs a question, never a leak.
- Questions that remain on GitHub come mostly from calls the replay could not read: arguments that
  were not valid JSON, writes with no repository named, and new repositories.
