# 27. Path rules follow links

Date: 2026-12-16

Status: accepted. Closes a limit listed in ADR 0003.

## Context

ADR 0003 matched path rules against the string the model sent, after collapsing `..`. A
symbolic link inside an allowed folder that points outside it got through: with
`~/projects/**` allowed, `~/projects/app/escape/id_rsa` reads `~/.ssh/id_rsa` if `escape` links
to `~/.ssh`. Repositories can contain links, and a write tool with a protected place
(ADR 0026) could be pointed at `.git/hooks` through a link with an innocent name.

## Decision

**A path has to be inside the rule twice: as written, and as it really is.** The written check
is the one from ADR 0003. The real check follows every link and junction in the value and in the
folder the pattern names, with `realpath`, and matches the result.

- Both are needed. Some servers collapse `..` themselves before opening a file and some pass the
  path on, and the two can name different files when a link comes before a `..`. Linux and
  macOS apply `..` after following the link before it; Windows applies it first.
- The part of a path that does not exist yet is kept as written, so a file about to be created is
  judged by the folder it would land in.
- A link whose target does not exist is followed too, since writing to it creates the target.
- A path that cannot be followed (a loop, a folder that cannot be read) is refused: the decision
  fails closed.
- Protected places (ADR 0026) are checked on both spellings, so a link named `docs` that leads to
  `.git/hooks` is refused, and so is a link named `.vscode` that leads anywhere.
- Paths are looked up at every call, not cached, since a link can be created between calls.

## Options rejected

- **Only the real path.** A server that collapses `..` itself would then open a file the real
  check never looked at.
- **Refusing every path that contains a link.** Package managers and monorepos create links
  inside projects, and macOS puts `/tmp` behind one.

## Limits

- **Check and use are two moments.** A link created after the check and before the server
  opens the file is not seen. The agent needs a tool that creates links, or another process, to
  use this.
- **One file system.** The real check looks at the machine mcp-moat runs on. For a remote server,
  or one in another container, the path usually does not exist locally and is judged as written.
- **Hard links** are files, not links, and are judged where they are.
