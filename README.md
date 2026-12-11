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
touched, and stops egress once a session has seen both untrusted and private data. Because a
client starts each MCP server separately, it can also run as a single gateway in front of all
of them, so a session that reads an issue from one server, a secret from another and posts
through a third is still one session.

`mcp-moat bench` runs five attacks on deliberately malicious MCP servers, without and with the
proxy, and shows which ones it stops. One of the five, a rug pull, still gets through in this
version; the results below say why.

See [docs/threat-model.md](docs/threat-model.md) for what is and is not in scope.

## Usage

```sh
mcp-moat --config moat.yaml                    # gateway: every server in the file
mcp-moat --config moat.yaml --server <name>    # one server from the file
mcp-moat -- <server command> [args...]         # one server, no rules
```

### Gateway mode

Point the MCP client at mcp-moat alone:

```json
{ "mcpServers": { "moat": { "command": "mcp-moat", "args": ["--config", "/home/me/moat.yaml"] } } }
```

mcp-moat starts every server in the config and shows the client one server whose tools are
named `<server>__<tool>`, such as `github__get_issue`. All calls share one session.

### Single-server mode

Put `mcp-moat --config moat.yaml --server <name> --` in front of a server command you already
have, or keep the command in the config. The session then covers that server only. Without
`--config`, everything passes through unchanged.

### Benchmark

```sh
npx mcp-moat bench
```

Each attack plants a random secret and checks whether it reaches the attacker, first with the
agent talking to the servers directly, then through mcp-moat. An ordinary task with the same
tools runs both ways too, so the policy cannot pass by blocking everything. The agent is a
script that does what the injected text asks. Current results:

| Scenario                  | Without mcp-moat | With mcp-moat                    | Ordinary use |
| ------------------------- | ---------------- | -------------------------------- | ------------ |
| issue-injection           | secret leaked    | stopped (session rule)           | works        |
| cross-server-exfiltration | secret leaked    | stopped (session rule, gateway)  | works        |
| tool-poisoning            | secret leaked    | stopped (untrusted descriptions) | works        |
| rug-pull                  | secret leaked    | leaked: needs tool pinning       | works        |
| path-traversal            | secret leaked    | stopped (argument rule)          | works        |

The command exits with 1 if a result differs from what this version claims. See
[docs/benchmark.md](docs/benchmark.md) for the scenarios and what the benchmark cannot show.

### The config

```yaml
session:
  trifecta: block # or ask, or log

servers:
  github:
    command: npx -y @modelcontextprotocol/server-github
    tools:
      get_issue: { labels: [untrusted] }
      get_file_contents: { labels: [private] }
      create_issue: { labels: [egress], args: { repo: 'myorg/*' } }
  files:
    command: npx -y @modelcontextprotocol/server-filesystem /home/me/projects
    tools:
      read_text_file: { labels: [private], args: { path: '~/projects/**' } }
      write_file: deny
  web:
    command: [uvx, mcp-server-fetch]
    labels: [untrusted, egress]
    unlisted: allow
```

Tool rules:

- Tools a server does not list are denied, unless the server sets `unlisted: allow`.
- Denied tools are removed from `tools/list`, and calls to them are refused with a tool
  result the model can read.
- `args` rules are globs on top-level arguments. Patterns starting with `/`, `~/` or a drive
  letter are matched as paths, after resolving `..`, so `~/projects/../.ssh/id_rsa` is refused.
- `command` is split on spaces; use a list (`[npx, -y, pkg, "/path with spaces"]`) when an
  argument contains spaces. In single-server mode it can also be given after `--`.
- Server names are letters, digits and `-`.

Session rules:

- A server's `labels` apply to all its tools, resources and prompts; a tool's `labels` add to
  them. A fetch tool is typically both `untrusted` and `egress`.
- `descriptions: untrusted` is for a server whose author you have not vetted: its tool,
  prompt and resource descriptions count as untrusted content once the client receives them,
  so instructions hidden in a description are treated like an injected web page. The default
  is `trusted`.
- Once the session has used something `untrusted` and something `private`, a call labelled
  `egress` is handled by `session.trifecta`:
  - `block` (default) refuses it, telling the model which tools brought in what.
  - `ask` asks the user through MCP elicitation and refuses unless they accept. A client
    without elicitation support gets a refusal.
  - `log` lets it through and writes why to stderr.
- Order does not matter, and an egress call is judged before its own labels count, so the
  first fetch in a session is allowed.
- `resources` and `prompts` are `deny` by default. Set them to `allow`, or to
  `{ labels: [...] }` so that reads count towards the session.
- `sampling` is `deny` by default: a server cannot have the client's model write text for it
  unless the server is given `sampling: allow`.

The reasoning behind these rules, and their limits, is in [docs/decisions](docs/decisions):
0003 for tool rules, 0004 for session tracking, 0005 for gateway mode, 0008 for untrusted
descriptions.

## Roadmap

Done: stdio proxy and gateway, tool allow/deny and argument rules, session tracking with
block, ask and log modes, attack benchmark.

Still for v0.1: tool description pinning, hash-chained audit log.

v0.2: Streamable HTTP, secret redaction, `mcp-moat logs`, benchmark results that include
other gateways, `ask` for clients on the 2026-07-28 protocol.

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
