# 14. Secret redaction

Date: 2026-12-12

Status: accepted

## Context

Tools read files, logs, issues and databases, and those hold credentials: a `.env` file, a CI
log that echoes a key, a connection string. Once a secret is in the model's context, mcp-moat
cannot follow it. The model can repeat it in a reply, put it in a link the client renders, or
pass it to a tool on a server that is not behind the proxy. The session rules (ADR 0004)
judge where data may go; they do not stop the secret reaching the model in the first place.

## Decision

**Secrets in what servers send back are replaced before the client sees them.** Every string
and field name in a tool result, resource read, prompt, error answer and server log message is
scanned, and each secret becomes `[redacted:<kind>]`. The rest of the result is kept: the
model can still use a `.env` file whose values it cannot see. This applies whatever the labels
say, since a secret can turn up in any output. Tool lists and descriptions are not rewritten:
they are pinned as the server sends them (ADR 0009).

**Secrets in the arguments of egress calls are refused, not rewritten.** If a call labelled
`egress` carries a secret, mcp-moat refuses it by default (`redaction.arguments: block`), or
asks the user (`ask`), or only logs it (`log`). This catches a secret that reached the model
some way mcp-moat never saw, such as the user pasting it. Rewriting the arguments instead
would send a call the model did not make and hide that anything happened. Calls without the
`egress` label are not checked: passing a token to a tool that stores or uses it locally is
normal. When the session rule also objects to the same call, the stricter mode wins and both
reasons are given.

**Binary data is skipped only where MCP defines it.** The blob of a resource and the data of an
image or audio block are left alone when they are base64, because a match inside base64 is
noise and rewriting it would corrupt the file. Skipping every field called `blob` would let a
secret through under that name, so text there is scanned, and so is everything in structured
content. Arguments have no binary fields in MCP, so nothing in them is skipped.

**Only known formats are detected.** The built-in kinds have a fixed prefix or a fixed frame:
AWS, GitHub, GitLab, Slack, Stripe, Google, OpenAI and Anthropic keys, JWTs, private key
blocks, AWS secret keys next to their usual name, and passwords inside URLs. Generic
"high-entropy string" detection is left out on purpose: hashes, IDs, commit SHAs and base64
data all look random, and a proxy that rewrites them breaks the tools it sits in front of.
Users add their own formats as named regular expressions (`redaction.patterns`) and turn off
built-ins that misfire (`redaction.disable`).

**The audit log records kinds and counts, never values.** A `redacted` entry names the server,
the operation and how many of each kind were found. A refused call records the reason, which
names kinds only. The log never holds what it was meant to keep out of reach.

**A server can be exempted** with `redaction: off`, for one whose purpose is to hand the agent
a secret it is meant to use. `redaction.results: log` reports findings without rewriting
anything, to try the rules on real traffic before they change it.

## Limits

Redaction reduces how often a secret reaches the model; it does not guarantee it never does.

- **False negatives.** A secret in a format nobody described, such as a plain password,
  an internal token or a key from a provider not listed, passes. So does one that is
  encoded (base64, URL-encoded, split across lines or across two results) or inside binary
  data, which is not scanned. An AWS secret key has no prefix, so it is found only when its
  name is in the same string (`aws_secret_access_key=...`), not when the two are a JSON field
  and its value.
- **False positives.** A string that has the shape of a key but is not one (a documentation
  example, a test fixture) is rewritten too. A tool that has to read real keys, such as a
  secrets manager, needs `redaction: off` or a disabled kind.
- **The client's own input.** What the user types or pastes never passes through mcp-moat.
  The egress check is the only point where such a secret is seen, and only for egress calls.

## Consequences

- Every string of every result is scanned with a dozen regular expressions. They are
  linear in the length of the text, which for tool results is negligible next to the call.
- `mcp-moat bench` gains a `secret-in-output` scenario: a deploy log holding a cloud key.
- A custom pattern runs on all traffic. A pattern that matches an empty string is refused at
  start, and a slow one slows every call; the config is trusted to be sensible.
