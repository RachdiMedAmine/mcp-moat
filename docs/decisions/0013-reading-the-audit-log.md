# 13. Reading the audit log

Date: 2026-12-12

Status: accepted

## Context

ADR 0010 made the audit log tamper-evident and left reading it for later. JSON Lines with
hashes is easy for `jq` and hard for a person, and since ADR 0012 a listening mcp-moat writes
one log per client session, so a question like "what was refused this morning" spans many
files.

## Decision

`mcp-moat logs` reads every log in a folder (or the folder a config points to), and prints the
entries oldest first across all sessions, one line each:

```
2026-12-12T10:31:05Z  223a4203  refused    web  web__post_comment by session: this session has...
```

- **Verified while read.** Each file's chain is checked as it is read. Entries before a break
  are shown; the break is reported on stderr and nothing after it is shown, because nothing
  after it can be trusted. Any break makes the exit code 1, as `mcp-moat audit` does. The
  user still sees the trustworthy part of a damaged log instead of nothing.
- **Filters** by session (an ID or the start of one, as the output shows it), server, decision,
  event, and time. Times are ISO 8601 or a span back from now (`30m`, `12h`, `7d`); a time
  that is neither is refused rather than guessed at. A session's `start` entry names its
  servers, so it matches a filter on any of them.
- **UTC throughout.** Times are printed as stored, in UTC, so lines from different machines or
  time zones compare without conversion.
- **`--json`** prints the matching entries exactly as stored, hash included, so the output of
  `logs --json` can be checked or processed with other tools without mcp-moat.
- **Text that came from outside is escaped.** Tool names, URIs and reasons can come from the
  model or a server. Control characters are printed as `\u` escapes, so a tool name cannot
  start a fake line or send escape sequences to the terminal.
- **Every field is treated as untrusted.** The chain is not signed (ADR 0010), so a forged file
  can pass verification with any content. Unknown or malformed entries are printed as JSON
  rather than crashing the reader.

No following (`tail -f`) and no paging: the output is meant for `less`, `grep` and `jq`.

## Consequences

- Reading loads each file whole. Logs are one session each, so they stay small; a single
  enormous session would be slow to read, not wrong.
- The text format is for people and may change; scripts should use `--json`.
