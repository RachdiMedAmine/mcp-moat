# 1. Support stdio before Streamable HTTP

Date: 2026-12-11

Status: accepted. ADR 0012 adds Streamable HTTP on top of it.

## Context

MCP defines two transports: stdio, where the client starts the server as a child process and
exchanges newline-delimited JSON-RPC over its stdin and stdout, and Streamable HTTP, where the
server is a web endpoint. (The older HTTP+SSE transport is deprecated.) mcp-moat has to
support both eventually, but the first release should do one well.

## Decision

Build the stdio transport first, and keep the proxy core independent of the transport by
working on the SDK's `Transport` interface (`send`, `onmessage`, `onclose`).

## Reasons

- **It is where the attacks are.** The servers in the lethal-trifecta incidents (GitHub,
  filesystem, database servers) are usually run locally over stdio, started by the client.
- **It cannot be bypassed by accident.** The client starts mcp-moat instead of the server, so
  for that server there is no direct path around the proxy. Over HTTP the client could still
  be pointed at the real URL.
- **No new attack surface.** A stdio proxy opens no port. An HTTP proxy needs authentication,
  Origin checks against DNS rebinding, and care about which interface it binds to, which is
  security work that would compete with the core features.
- **Simpler framing.** One JSON message per line, one connection per session. HTTP adds the
  `Mcp-Session-Id` header, SSE streams, resumption and OAuth. Getting the policy and session
  logic right first, on the simple transport, means HTTP is then a transport problem only.

## Consequences

- v0.1 cannot front remote (hosted) MCP servers. Users with only remote servers have to wait
  for v0.2.
- Because the core uses the `Transport` interface, HTTP support means adding a transport pair,
  not changing the policy code. If the core starts depending on stdio details, that is a bug
  against this decision.
- One stdio connection is one client session, which gives the session tracking a natural
  boundary for a single server. How session state is shared when several servers are each
  behind their own proxy is a separate decision.
