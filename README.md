# mcp-moat

A local proxy that sits between an MCP client (Claude Desktop, Claude Code, Cursor, any agent)
and an MCP server, and enforces security rules on the traffic between them.

Status: early development, not yet published. The plan for v0.1 is below; this README only
describes what works today.

## Why another MCP gateway

Most MCP gateways check one tool call at a time. The attacks that have actually hurt people
(the GitHub MCP private-repo leak, the Supabase MCP token leak) are not visible in any single
call. They need three things in the same session: a tool that reads untrusted content, a tool
that reads private data, and a tool that can send data out. Simon Willison calls this the
lethal trifecta.

mcp-moat labels tools as `untrusted`, `private` or `egress`, follows what a session has
touched, and stops egress once a session has seen both untrusted and private data. It also
ships an attack benchmark: a set of deliberately malicious MCP servers you can run with and
without the proxy to see what it stops and what it does not.

See [docs/threat-model.md](docs/threat-model.md) for what is and is not in scope.

## Usage

```sh
mcp-moat -- <server command> [args...]
```

In an MCP client config, put `mcp-moat --` in front of the server command you already have.

## Roadmap

v0.1: stdio proxy, tool allow/deny and argument rules, session labels (block or log), tool
description pinning, hash-chained audit log, five benchmark scenarios.

v0.2: approval through MCP elicitation, Streamable HTTP, secret redaction, `mcp-moat logs`,
benchmark results that include other gateways.

v0.3: optional injection-detection model, policy packs, Docker image.

## Development

Requires Node 20 or later.

```sh
npm install
npm run lint
npm run typecheck
npm test
```

Design decisions are recorded in [docs/decisions](docs/decisions).

## License

Apache-2.0. See [LICENSE](LICENSE).
