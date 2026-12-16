# 28. Signed audit log

Date: 2026-12-16

Status: accepted. Adds to ADR 0010.

## Context

ADR 0010 chained each audit entry to the one before it. The chain shows that an entry was
edited, removed or reordered, but anyone who can write the file can rewrite it from the start
and recompute every hash, and the result checks as intact. A log copied off the machine, to a
colleague or a log store, proves nothing about where it came from.

## Decision

**Every entry is signed with an Ed25519 key, and the first entry names the public key.** The
signature covers the entry's hash, which already covers the entry and the chain before it.

**The key is created on first use, beside the config**: `moat.yaml` gets `moat.key`, written
with `wx` and mode 0600, like the pin file that already lives there. mcp-moat prints its
fingerprint once, when it creates it. `audit: { key: <file> }` puts it elsewhere and
`audit: { key: off }` turns signing off.

**`mcp-moat audit` shows who signed each log, and `--key <fingerprint>` requires it.** The
fingerprint is the first 128 bits of the SHA-256 of the public key, written as 32 hex
characters. Without `--key`, a log that names a key is checked against that key, which catches
editing but not a forger who signs with a key of their own; the fingerprint on screen is there
to compare. With `--key`, a log signed by another key, or not signed, fails.

**A log is signed throughout or not at all.** The first entry decides. A signature in a log that
names no key is an error, so stripping the key from a signed log does not pass quietly; it
breaks the first entry's hash instead.

## Options rejected

- **Signing checkpoints every so many entries**, as some gateways do. Entries after the last
  checkpoint would be unsigned, and an Ed25519 signature costs tens of microseconds, much less
  than the synchronous write each entry already needs.
- **Keeping the key inside the audit folder.** Copying the folder to a log store would copy the
  private key with it.
- **Keeping the key in the home folder.** A Docker container starts with an empty home, so each
  run would sign with a new key.
- **Publishing chain heads to an external log** (such as a transparency log). It is the only way
  to detect a log cut short or deleted, but it needs a service and a network call per session.
  Left for later.

## Limits

- **Same account, same reach.** The key is a file readable by the account that runs mcp-moat.
  Anyone who can read it can sign. It protects logs from people and tools that can write the
  logs but not read the key, and lets a log be checked once it has left the machine. It does
  not protect against someone who already controls the account.
- **The end can still be cut off, and files deleted** (ADR 0010).
- **The fingerprint must be kept elsewhere.** Compared with a fingerprint read from the same
  machine at the same time, `--key` proves nothing.
- On Windows the file mode is ignored; the key inherits the folder's permissions.
- `moat.key` must not be committed or shared. Anyone with it can sign logs as this install.
