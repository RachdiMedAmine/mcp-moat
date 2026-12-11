# 6. Stay on the 1.x MCP SDK for now

Date: 2026-12-11

Status: superseded by ADR 0011, which found that v2 2.5.0 implements 2026-07-28 behind an
opt-in, and moved to v2.

## Context

MCP has a 2026-07-28 revision. It adds `server/discover`, per-request metadata in place of the
`initialize` handshake, `subscriptions/listen`, and "input required" results, where a tool
asks for user input inside its result and the client retries the call with the answers.

`@modelcontextprotocol/sdk` 1.x (1.32.2 at the time of writing) implements up to 2025-11-25.
The split v2 packages (`@modelcontextprotocol/core`, `server`, `client`, 2.5.0) carry the
2026-07-28 schemas, but still declare 2025-11-25 as their latest supported version: the newer
revision is only partly implemented there too.

## Decision

Stay on 1.x. Move when the v2 packages declare 2026-07-28 as supported, or when `ask` mode for
2026-07-28 clients is needed, whichever comes first.

## Reasons

- The single-server proxy relays messages and never negotiates a version (ADR 0002). Clients
  and servers on 2026-07-28 talk through it unchanged; `test/protocol-2026.e2e.test.ts` checks
  this, including an input-required round trip.
- The new `server/discover` result carries capabilities but no tool list, so it does not open
  a way around the tool filter. The proxy hides turned-off capabilities in it as it does for
  `initialize`.
- An input-required retry is a new `tools/call`, so the policy and session check it again.
- Moving now would trade a well-known API for one that does not yet deliver the feature that
  motivates moving.

## Consequences

- Gateway mode is built on the 1.x `Server` and `Client` classes, so it speaks 2025-11-25 to
  both sides. Moving to v2 means porting `src/gateway.ts`; the relay only uses the transports
  and message types.
- `ask` refuses for 2026-07-28 clients (ADR 0004) until this is revisited.
