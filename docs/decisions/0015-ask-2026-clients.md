# 15. Asking clients on the 2026-07-28 revision

Date: 2026-12-12

Status: accepted. Replaces the last point of ADR 0004's consequences.

## Context

`ask` mode puts a question to the user through MCP elicitation (ADR 0004). Up to 2025-11-25
the server sends the client an `elicitation/create` request while the call waits. The
2026-07-28 revision has no channel for a server to send requests on its own. Instead, a call
can end with an `input_required` result that carries the questions, and the client retries
the call with the answers and a `requestState` string the server gave it.

Until now mcp-moat refused `ask` for clients on that revision in single-server mode. The
gateway did not serve the revision at all: a client that could fall back to 2025 did, and one
pinned to 2026-07-28 could not connect.

## Decision

**mcp-moat asks in band.** When a call from a 2026-07-28 client needs the user's approval,
mcp-moat answers it with an `input_required` result of its own, whose one question has the key
`mcp-moat.approval`. Nothing is held while the user thinks. The client asks the user and
retries the call with the answer.

**The state is sealed.** `requestState` passes through the client and the model can see and
change it, so mcp-moat seals it with HMAC-SHA256. The key is 32 random bytes made for the
session and kept only in memory. The sealed state names the call (the operation and a digest
of its arguments) and the reason the user was given. It also holds a nonce and an expiry ten
minutes ahead. A retry is refused if its state was edited or minted by another session. It is
also refused if the state has expired, was already used, or belongs to different arguments.
That stops an approval for posting "hello" from being spent on posting the deploy key. Each
refusal is in the audit log.

**A retry is judged again.** Policy and pin checks run as for any call. Then the user's answer
counts only if the session would still ask about this call for the same reason. If the session
has moved on (another private read, say), the call is judged afresh, which may mean asking
again or refusing.

**The server's own rounds are kept intact.** In single-server mode the server behind mcp-moat
may use `input_required` itself.

- If the held request was already a retry of the server's own question, its `requestState`
  and answers go into mcp-moat's sealed state. They are given back to the server once the
  user has answered.
- If the server answers an approved call with a question of its own, mcp-moat wraps the
  server's state in a sealed continuation of the approval. The server's later rounds then go
  through without asking the user again, while the reason is unchanged.

**The gateway serves both revisions over stdio**, through the SDK's `serveStdio`, which reads
the client's opening exchange. It asks every client, of either revision, by returning
`input_required`. For a 2025 client the SDK turns that result into an ordinary elicitation
request and feeds the answer back, so there is one way of asking and one seal to check.

**Over HTTP (`--listen`), mcp-moat stays on the 2025 revision.** 2026-07-28 HTTP has no
sessions: every request stands alone. mcp-moat's session rules need a session (ADR 0004,
ADR 0012). A client that can fall back uses 2025-11-25; one pinned to 2026-07-28 cannot
connect. A single-server proxy over stdio relays whatever the client and server agree on.

## Consequences

- `ask` works for 2026-07-28 clients in both modes over stdio. A client without form
  elicitation still gets a refusal, as before.
- A 2026-07-28 client of the gateway gets nothing a server sends unasked. The revision has no
  channel for it. Servers behind the gateway are not offered elicitation, sampling or roots
  for such a client, and their log messages are dropped. Tool list changes travel through
  `subscriptions/listen` in that revision. The gateway leaves that to the SDK, and it is not
  yet tested.
- In single-server mode, mcp-moat's own results to a 2026-07-28 client now carry
  `resultType: 'complete'`, which that revision requires. Before, a refusal sent to such a
  client was a result the client rejected.
- A sealed state carries the reason in full, so it is a few hundred bytes, plus whatever server
  state it wraps. The used nonces of a
  session are kept until it ends.
