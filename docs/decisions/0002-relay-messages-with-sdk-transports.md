# 2. Relay JSON-RPC messages using the SDK transports

Date: 2026-12-11

Status: accepted; amended by ADR 0004 (verdicts that wait) and ADR 0005 (gateway mode)

## Context

A proxy can sit in front of an MCP server at three levels:

1. **Bytes.** Copy stdin and stdout through. Fully transparent, but the proxy cannot see a
   tool call, so it cannot enforce anything.
2. **JSON-RPC messages.** Parse each line into a message, decide what to do with it, and
   write it out again. The proxy sees every request, response and notification, but does not
   take part in the protocol.
3. **MCP sessions.** Run an SDK `Server` towards the client and an SDK `Client` towards the
   real server, and translate between them. The proxy becomes a protocol endpoint on both
   sides.

## Decision

Work at level 2, using the SDK's `StdioServerTransport` (towards the client) and
`StdioClientTransport` (towards the server) for framing and parsing, and relaying the parsed
`JSONRPCMessage` objects between them.

## Reasons

- Level 3 would make mcp-moat negotiate its own capabilities and protocol version with each
  side. Anything the proxy's SDK version does not know (new methods, new capabilities, a newer
  protocol version) would be dropped or renegotiated down. A security layer should not
  silently change what the two ends can do.
- Level 2 still sees `tools/list` and `tools/call`, which is everything the policy and session
  rules need. A request the policy refuses can be answered by the proxy itself without
  involving the server.
- Using the SDK transports rather than our own line framing means the parsing matches what
  real clients and servers do, including the buffer size limit.
- The SDK schemas are strict about the JSON-RPC envelope but keep unknown fields inside
  `params` and `result`, so `_meta` and new protocol fields pass through. The end-to-end tests
  check this.

## Consequences

- A line that is not a valid JSON-RPC message is dropped and reported on stderr. This is
  deliberate: the proxy cannot apply policy to something it cannot read, so it does not pass
  it on.
- The child gets the proxy's full environment. The SDK's default is a short allow-list of
  variables, which would break servers that read their token from the environment and make
  the proxy visible.
- The SDK's stdio transport does not expose the child's exit code. mcp-moat exits 1 when the
  server cannot be started (spawn errors) and 0 otherwise, rather than mirroring the server's
  exit code. MCP clients treat both as "server disconnected".
- Verdicts are immediate for almost every message, so message order is preserved in each
  direction. Since ADR 0004, a verdict can also be a promise: `ask` mode holds an egress call
  while the user decides. Other messages pass it meanwhile. That reorders only independent
  requests, which JSON-RPC allows; a cancellation of the held call is handled by the proxy,
  since the server never saw the call.
- `@modelcontextprotocol/sdk` 1.x supports protocol versions up to 2025-11-25. The newer
  2026-07-28 protocol is implemented in the split v2 packages (`@modelcontextprotocol/core`,
  `server`, `client`). The JSON-RPC envelope is unchanged, so relaying works across versions,
  but features that depend on protocol semantics (elicitation in particular, which 2026-07-28
  moves into "input required" tool results) need to be designed against both. ADR 0006
  recorded the decision to stay on 1.x; ADR 0011 moved to the v2 packages.
- Gateway mode (ADR 0005) deliberately works at level 3, because one session across several
  servers needs one endpoint in front of all of them. The single-server relay stays at level 2.
