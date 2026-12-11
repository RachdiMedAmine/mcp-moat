# 10. Hash-chained audit log

Date: 2026-12-11

Status: accepted

## Context

When an agent has done something it should not have, the user needs to know what it called,
what mcp-moat allowed or refused, and why. Logs on stderr are lost when the host does not keep
them, and anyone with access to a plain log file can edit it without trace.

## Decisions

**What is recorded is every decision mcp-moat makes**, not the traffic:

- the start of a session (mode, servers, version, trifecta mode) and its end;
- each tool call, resource read and prompt: forwarded, refused (by `policy`, `pin`, `session`
  or `audit`), or asked, with the reason;
- the user's answer in `ask` mode;
- descriptions counted as untrusted (ADR 0008);
- servers pinned on first use, and tool changes withheld or let through (ADR 0009).

Results are not recorded. They can be large and are mostly the data the user wants to protect,
and the decision is what an audit needs.

**Arguments are written as a SHA-256 digest by default.** Written in full, the log would hold
every secret the agent ever passed to a tool, and become a target itself. A digest still lets
someone confirm that a given value was sent. A digest of a short, guessable value (a PIN, a
yes/no) can be brute-forced, so the digest hides long values, not small ones. `arguments:
full` writes them as they are, for setups where the log is stored as carefully as the data.

**One JSON Lines file per session, in a folder beside the config.** `moat.yaml` gets
`moat.audit/`, or the folder the config names in `audit.dir`. Several gateways run at once,
one per host; a single shared file would need a lock across processes to keep one chain, and
Node has no portable file lock. One file per session keeps each chain written by one process.
Files are created with `wx`, so an existing file is never appended to.

**Each entry carries the hash of the one before it.** The hash is SHA-256 over the entry's
canonical JSON (sorted keys), including the previous hash and a sequence number. The first
entry's previous hash is 64 zeros. `mcp-moat audit <file or folder>` recomputes the chain and
exits with 1 at the first entry that was edited, removed, reordered or added after the end.

**Writes are synchronous and come before the decision takes effect.** An entry is on disk
before the call it describes is forwarded. If a write fails, the log stops, says so on stderr,
and from then on the guard refuses every call with the reason "the audit log cannot be
written". If the log cannot be created at startup, mcp-moat does not start.

## Limits

- **The end of a log can be cut off.** A chain proves that what is there is unaltered, not
  that nothing came after it. A session that ends normally writes an `end` entry, and
  `mcp-moat audit` reports logs without one, but a cut log looks the same as a process that
  crashed. Whole files can be deleted. Both need the chain head to be stored somewhere the
  attacker cannot write, such as an append-only log service; that is not part of v0.1.
- **The chain is not signed.** Someone who can rewrite the whole file can recompute every
  hash. The chain catches editing of an existing log, not forging a new one.
- **The log is local.** It lives with the config, under the same user account as the agent.
  It is a record for the user, not a defence against an attacker who already controls the
  machine.

## Consequences

- Every forwarded call costs one synchronous write. For a proxy whose calls take
  milliseconds to seconds, that is not measurable.
- A full disk stops all forwarding until the log can be written again, by design.
- Viewing and filtering the logs (`mcp-moat logs`) is planned for v0.2.
