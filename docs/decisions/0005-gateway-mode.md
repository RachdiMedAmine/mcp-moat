# 5. Gateway mode for sessions that span servers

Date: 2026-12-11

Status: accepted

## Context

An MCP client starts each stdio server as its own process. Put mcp-moat in front of each, and
each proxy sees one server's calls. The typical trifecta crosses servers: a web or issue
tracker server brings in untrusted text, a filesystem or vault server reads private data, a
mail or chat server sends. No single proxy sees all three. A test in `test/gateway.e2e.test.ts`
shows per-server proxies letting such an attack through.

Three ways to get one session across servers:

- **Shared state between proxies.** Each proxy reports labels to a common store (a daemon or a
  locked file). Keeps every proxy a transparent relay. But nothing on the wire says which
  proxies belong to the same client session; the parent process id is a guess that breaks with
  wrappers such as `npx` or `cmd /c`. Two proxies acting at the same moment race on the store.
- **One process in front of all servers.** mcp-moat starts every server in the config and
  presents itself to the client as a single MCP server. All state lives in one process, so the
  session is exact.
- **Per server only.** Simple, but leaves the common case unprotected.

## Decision

Add a gateway mode: `mcp-moat --config moat.yaml` with no `--server`. The single-server proxy
stays, for one server or for protocol features the gateway does not cover.

- Tools and prompts are exposed as `<server>__<name>`. Server names are limited to letters,
  digits and `-`, so the split is unambiguous, and the result uses only characters that hosts
  strict about tool names accept (letters, digits, `_` and `-`).
- Resource URIs keep their original form, since clients and servers recognise schemes such as
  `file://`. A read is routed to the server that listed the URI or has a template matching it;
  if none or several do, it is refused rather than guessed.
- Servers start after the client's `initialized` notification, so each can be offered the
  client's own capabilities: elicitation and roots as declared, sampling only where the policy
  allows it.
- Requests that servers send for the user (elicitation, roots, sampling) are relayed to the
  client. Elicitation messages are prefixed with the server name, because the user only sees
  mcp-moat as the server.
- Cancellation, progress, logging (with the server name as logger) and list-change
  notifications are relayed. Requests to servers have no gateway timeout: the client decides
  how long it waits.
- A server that fails to start is logged and left out; the others keep working. A server that
  exits later loses its tools, and the client is told the tool list changed.

## Consequences

- The gateway is an MCP endpoint, which ADR 0002 avoided for the relay. It negotiates its own
  protocol version with the client and with each server, and it only passes what it
  understands. Protocol features newer than the SDK it is built on (ADR 0006) do not reach
  through it; the single-server relay passes them. This is the price of an exact session.
- Lists are merged and returned in one page. Pagination from the servers is followed in full.
- Server `instructions` are not passed on: the gateway answers `initialize` before the
  servers start. Completions and tasks are not offered.
- Hosts that limit the length of tool names may reject long `<server>__<tool>` names.
  Server names can be kept short in the config.
- The MCP SDK client handles progress notifications one microtask after reading them, so
  progress that arrives in the same read as the result is dropped by such clients. The gateway
  relays each notification before the result, but cannot control how the client reads them.
