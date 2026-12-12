# 12. Streamable HTTP on both sides

Date: 2026-12-12

Status: accepted. ADR 0015 explains why `--listen` stays on the 2025 revision.

## Context

ADR 0001 built stdio first and kept the core on the SDK's `Transport` interface so HTTP would
be a transport problem only. Streamable HTTP now matters on both sides:

- **Remote servers.** Hosted MCP servers, public or internal to a company, are
  reached by URL, not started as a command. A user whose servers are remote could not put
  mcp-moat in front of them.
- **Clients over HTTP.** Some agents and frameworks only speak HTTP to their tools, and a
  long-running mcp-moat can serve several clients at once.

## Decision

**Remote servers.** A server in the config can have `url:` instead of `command:`, plus
`headers:` whose values may use `${NAME}` to read an environment variable. mcp-moat connects
with the SDK's Streamable HTTP client transport, as its own MCP client, in both single-server
and gateway mode.

- A URL must be `https`, except on this machine (`localhost`, `127.0.0.0/8`, `::1`), because
  headers usually carry a token.
- Header values come from the config with environment variables filled in at start. A variable
  that is unset or empty stops mcp-moat with an error that names the variable, never a value.
  Tokens therefore live in the environment, not in the file, and are never logged.
- No OAuth. A server that needs an OAuth flow is out of reach until a later version; a token
  in a header covers personal access tokens and API keys.

**Clients over HTTP.** `--listen host:port` serves Streamable HTTP at `/mcp` instead of stdin
and stdout, in every mode.

- The address must be loopback. There is no TLS, so anything else would put the token on the
  network in the clear. Putting mcp-moat behind a TLS proxy on another machine is not
  supported.
- Every request needs `Authorization: Bearer <token>`, with the token in `MCP_MOAT_TOKEN`, at
  least 32 characters. It is compared in constant time and never logged, and the variable is
  removed from the environment of the servers mcp-moat starts.
- `Host` must name this machine and `Origin`, when present, must be a local origin. A web page
  in the user's browser can reach a loopback port, and DNS rebinding can make it look
  same-origin; the checks stop both. The token stops a page that guesses the port.
- **One MCP session, one moat session.** Each HTTP session gets everything a stdio client
  would: its own servers, its own session state and its own audit log. Only an `initialize`
  request starts one, since starting a session starts servers. A request with an unknown
  `Mcp-Session-Id` gets 404, which tells the client to start again.
- Sessions are capped (16) and one with no open stream or request for 30 minutes is closed.
  A connected client keeps its event stream open and is never idle; the timeout is for
  clients that left without ending their session, whose servers would otherwise keep running.
- Messages are kept in memory per session so a client whose stream dropped can reconnect
  with `Last-Event-ID` and receive what it missed, such as the answer to a call held for
  approval. They are lost if mcp-moat restarts.

**Neither side sees the other's HTTP details.** The client's session ID, headers and token
are not forwarded to servers, and a remote server's session ID is never shown to the client.
mcp-moat relays MCP messages, as over stdio; each hop has its own session.

## What the relay needed

The relay was transport-independent as ADR 0001 meant it to be, with three exceptions, all
added to `runProxy` and none in the policy code:

- Over HTTP a message to the client has to say which request it belongs to, so it goes on
  that request's stream. A held call's approval question, its cancellation, and a server's
  progress notifications now carry the request they belong to. Over stdio this is ignored.
- A request that cannot be delivered, because a remote server is down or refused it, gets
  an error reply. Over stdio a failed write meant the process had gone, and the session ended
  with it; over HTTP one request can fail while the session goes on.
- The protocol version negotiated by `initialize` is handed to the server-side transport,
  which sends it as a header on later requests, as the specification requires.

## Consequences

- Session state lasts as long as the MCP session. A client that is swept as idle, or that
  starts a new MCP session in the same conversation, starts with a clean state while the
  model still remembers what it read. The same is true of a restarted stdio client.
- A server behind a URL is only behind mcp-moat if the client cannot reach it directly.
  For a hosted server that is usually false: the user has to give the URL and token to
  mcp-moat only.
- Remote servers speak whatever protocol version they negotiate with mcp-moat. That includes
  2025 era only until the gateway serves 2026-07-28 (ADR 0011).
