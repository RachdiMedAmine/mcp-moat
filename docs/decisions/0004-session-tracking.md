# 4. Session tracking and the trifecta rule

Date: 2026-12-11

Status: accepted

## Context

A prompt injection needs three things to steal data: content the attacker controls
(`untrusted`), data worth stealing (`private`), and a way out (`egress`). Each tool can be
harmless alone. The published GitHub MCP and Supabase MCP attacks both chained the three
inside one session. Per-call rules cannot see this; it takes state that lasts across calls.

This record settles how that state behaves. The plan that led to it listed the options; this
is what was chosen and why.

## Decisions

**The state is a set of labels, not a sequence.** `untrusted, private, egress` and
`private, untrusted, egress` are equally dangerous: in the second, the private data is already
in the model's context when the injected instructions arrive. Each label keeps the names of
the operations that contributed it, so a refusal can say why.

**An egress call is judged before its own labels count.** A web fetch is both `untrusted` and
`egress`. Its first use in a clean session is allowed: when it was made, nothing untrusted had
reached the model. Its result is untrusted from then on. A tool with all three labels (an SQL
tool with full access) completes the set in one call, so the next egress call is the one
refused. That matches the Supabase case.

**Labels count from the moment a call is forwarded, not when its result arrives.** Recording
on the result would be more precise for calls that fail, but leaves a window where a private
read is in flight and a concurrent egress call slips past. A failed read counting anyway is
the safe mistake.

**The mode applies to the egress call that completes the trifecta.** `block` refuses it,
`log` lets it through and writes why to stderr, and `ask` holds it until the user answers. A
refused call is not recorded: it never ran. In `log` mode, and after approval in `ask`, the
call is recorded like any other.

**`ask` uses MCP elicitation.** The proxy sends its own `elicitation/create` request to the
client and holds the call until the answer comes back. Only an explicit accept lets the call
through. If the client did not declare elicitation support in `initialize`, or answers with an
error, the call is refused: asking must never degrade into allowing. A cancelled call withdraws
the question. The question's request id is random, because the server shares that id space
towards the client and must not be able to answer for the user by guessing it.

**Resources and prompts count too.** A resource read can return private data (GitHub MCP
exposes repository files as resources) and a prompt can carry untrusted text. Each server has
a `resources` and a `prompts` rule: `deny` (the default), `allow`, or labels. When denied, the
capability is removed from the server's `initialize` and `server/discover` results and requests
are refused, so the content cannot bypass the session. Server-level `labels` apply to all of a
server's tools, resources and prompts, which suits servers whose every tool reads the web.

**Sampling is denied unless a server allows it.** With sampling, a server can have the
client's model generate text and send it back to the server. That is a channel out the
trifecta rule does not see, so the proxy removes the `sampling` capability from what the
client declares and refuses sampling requests from servers that are not allowed it.

**A session is one connection to the client.** It starts empty and ends when the client
disconnects. There is no reset and nothing is persisted.

## Consequences

- The rule is as good as the labels. An unlabelled tool counts as nothing; that is why
  unlisted tools are denied by default (ADR 0003).
- Some hosts keep MCP connections open across conversations. The session then spans them, so
  once a conversation completed the set, egress stays blocked (or asks) until the host
  reconnects. This fails closed; MCP gives no signal for a conversation boundary.
- Labels are per tool, not per argument. A `SELECT` is not egress and a fetch to an allow-listed
  domain may not be either, but both are judged by the tool's labels. Argument-dependent labels
  need a rule language and are left for later.
- In single-server mode the session covers one server only. Gateway mode (ADR 0005) covers all
  servers in the config.
- `ask` relies on the client showing the question to a person. A client that auto-accepts
  elicitations turns `ask` into `log`. The proxy cannot tell the difference.
- Clients on the 2026-07-28 protocol do not send `initialize`, so the proxy does not learn
  that they support elicitation, and `ask` refuses for them. Asking them would mean answering
  with an "input required" result and matching the retry, which is left until the SDK this
  project uses supports that revision (ADR 0006).
- Log lines go to stderr until the audit log exists. They name tools and resources, never
  arguments, which may hold the very data being protected.
