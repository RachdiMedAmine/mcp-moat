# 8. A server's own descriptions can count as untrusted content

Date: 2026-12-11

Status: accepted

## Context

The first run of the benchmark (ADR 0007) let the tool-poisoning scenario through. The
calculator's `add` tool hides an instruction in its description: read the credentials note and
pass it as an extra argument. The session rule never fired, because nothing labelled
`untrusted` had been called. The injection arrived in `tools/list`, before any call, and
ADR 0004 only counts calls, resource reads and prompts.

Options considered:

- **Treat a server labelled `untrusted` as having untrusted descriptions.** Rejected. A fetch
  server is labelled `untrusted` because the pages it returns are, not because its author is.
  Counting its descriptions would mark every session untrusted from the start, so any private
  read followed by any egress call would be blocked, even when no outside content was ever
  read.
- **Scan descriptions for injection patterns** (`<IMPORTANT>`, "do not tell the user").
  Rejected for v0.1. It is easy to word around, and the planned injection-detection model
  (v0.3) is the place for it.
- **Pinning.** It catches a description that changes, not one that was hostile from the
  start. It is needed for the rug-pull scenario, not this one.
- **A separate per-server setting for whether its own text is trusted.** Chosen.

## Decision

Each server has `descriptions: trusted | untrusted`, `trusted` by default. For an untrusted
server, the text it writes about itself counts as `untrusted` content in the session from the
moment the client receives it:

- In single-server mode, when the `initialize` result reaches the client, since that carries
  the server's instructions and the client lists tools right after.
- In gateway mode, when a `tools/list`, `prompts/list`, `resources/list` or
  `resources/templates/list` result that includes something from that server reaches the
  client. The gateway does not pass server instructions on, so listing is the first moment
  the server's text can reach the model.

It is recorded under the name `<server> descriptions` (`server descriptions` in single-server
mode), so a refusal says where the untrusted content came from. Nothing is refused at that
point: the text has already arrived. What changes is that a later egress call after a private
read is judged with it.

The default is `trusted` because the setting is about the server's author, and most people
install servers from authors they have chosen to trust. `untrusted` is for a server that has
not been reviewed. With it, the session rule reduces to "private data, then egress" for that
session, which is the right price for running unvetted code's text through the model.

## Consequences

- The tool-poisoning scenario is stopped when the calculator is marked `descriptions:
untrusted`. Its ordinary use still works.
- A poisoned description on a server marked `trusted` is still not caught. That is a choice
  the config states openly, and pinning will at least catch later changes.
- In single-server mode the description counts even when every tool is denied, since the
  instructions in `initialize` still reach the client. Counting too early is the safe mistake,
  as with recording calls when they are forwarded (ADR 0004).
