# 11. Move to the v2 MCP SDK

Date: 2026-12-11

Status: accepted. Supersedes ADR 0006. ADR 0015 makes the gateway serve 2026-07-28 over
stdio.

## Context

ADR 0006 kept mcp-moat on `@modelcontextprotocol/sdk` 1.x until the v2 packages supported the
2026-07-28 protocol revision, or until `ask` mode was needed for clients on that revision.
The v0.2 plan needs both: `ask` for 2026-07-28 clients, and Streamable HTTP, which would be
built twice if it were built on 1.x first.

Looking at v2 2.5.0 more closely than ADR 0006 did showed that the revision is implemented,
not partly implemented. It is off by default, which is why the default version list stops at
2025-11-25:

- A server built through `serveStdio(factory)` or `createMcpHandler(factory)` answers
  `server/discover` and serves both revisions from the same code.
- A client opts in with `versionNegotiation: { mode: 'auto' }`, or pins a revision.
- A tool handler can return `inputRequired(...)` to ask for input inside its result. On a
  2026-07-28 connection the client answers and retries the call. On a 2025 connection the SDK
  turns the same result into an ordinary elicitation request. `createRequestStateCodec` seals
  the state the client echoes back with an HMAC.

A throwaway check in a scratch folder confirmed this end to end over stdio. A 2026-07-28 client
negotiated 2026-07-28, received an input-required approval request and retried; a 2025 client
got the same approval as an elicitation. Nothing from that check is in the repository.

## Decision

Move to the v2 packages now, pinned to exact versions (`@modelcontextprotocol/server` and
`@modelcontextprotocol/client` 2.5.0), and drop 1.x.

This change keeps behaviour as it was: the gateway still speaks 2025-11-25 to its client and
to its servers. Serving 2026-07-28 clients from the gateway, and `ask` for them, is a separate
step on top of this one.

## What changed in the port

- Imports moved to `@modelcontextprotocol/server`, `@modelcontextprotocol/client` and their
  `/stdio` entry points. The `Transport` interface is the same, so the relay in
  `src/proxy.ts` did not change beyond imports.
- Request and notification handlers are registered by method name instead of by schema, and
  receive a context (`ctx.mcpReq.signal`, `ctx.mcpReq._meta`, `ctx.mcpReq.notify`) instead of
  `extra`. `McpError` is now `ProtocolError`.
- The gateway still uses the server-to-client push APIs (`getClientCapabilities`,
  `listRoots`, `sendLoggingMessage`, elicitation requests). v2 marks them deprecated because
  the 2026-07-28 revision replaces them; on a 2025 connection they are the right calls. Each
  use says so in a lint exception, so the move to 2026-07-28 serving can find them.
- Tool input schemas in the test and benchmark servers are wrapped in `z.object(...)`, as v2
  expects.

## Behaviour that changed

- The v2 stdio transport skips a line that is not JSON at all (stray output on stdout) without
  reporting it. JSON that is not a JSON-RPC message is still reported and dropped.
- The v2 `Client.listResources()` answers locally when the server has not declared resources,
  without sending a request. The test that checks the proxy's refusal now sends the request
  directly.

## Consequences

- The 2026-07-28 tools mcp-moat needs (discover, input-required results, sealed request state,
  per-request HTTP transports) are available without writing them.
- v2 is young and releases a minor version every few weeks. Exact pins mean an upgrade is a
  deliberate change with its own test run.
- The test servers that ship with the reference MCP servers still use 1.x internally. mcp-moat
  does not import 1.x itself any more.
