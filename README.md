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
mcp-moat --config moat.yaml --server <name> [-- <server command> [args...]]
```

In an MCP client config, put `mcp-moat --` in front of the server command you already have.
Without `--config` the proxy passes everything through unchanged.

With a config file, the named server's tool rules are enforced:

```yaml
servers:
  files:
    command: npx -y @modelcontextprotocol/server-filesystem /home/me/projects
    tools:
      read_text_file: { labels: [private], args: { path: '~/projects/**' } }
      read_multiple_files: { args: { paths: '~/projects/**' } }
      write_file: deny
  github:
    command: npx -y @modelcontextprotocol/server-github
    tools:
      get_issue: { labels: [untrusted] }
      create_issue: { labels: [egress], args: { repo: 'myorg/*' } }
```

- Tools a server does not list are denied, unless the server sets `unlisted: allow`.
- Denied tools are removed from `tools/list`, and calls to them are refused with a tool
  result the model can read.
- `args` rules are globs on top-level arguments. Patterns starting with `/`, `~/` or a drive
  letter are matched as paths, after resolving `..`, so `~/projects/../.ssh/id_rsa` is refused.
- `command` is split on spaces; use a list (`[npx, -y, pkg, "/path with spaces"]`) when an
  argument contains spaces. It can also be given after `--` instead.
- Labels are accepted but not enforced yet.

The full rules and their trade-offs are in
[docs/decisions/0003-tool-policy-semantics.md](docs/decisions/0003-tool-policy-semantics.md).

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
