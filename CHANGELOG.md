# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- `mcp-moat -- <command>` runs an MCP server over stdio and relays its messages unchanged.
- `--config` and `--server` enforce per-server tool allow/deny lists and argument rules from a
  YAML file.
- Session tracking: tools, resources and prompts carry `untrusted`, `private` and `egress`
  labels, and once a session has seen untrusted and private data, egress is handled by
  `session.trifecta`: `block`, `ask` (through MCP elicitation) or `log`.
- Gateway mode (`--config` without `--server`): one MCP server in front of every server in
  the config, with a single session across all of them.
- Per-server `resources`, `prompts` and `sampling` rules, all denied by default.
- Per-server `descriptions: untrusted`: a server's tool, prompt and resource descriptions
  count as untrusted content in the session, which catches poisoned tool descriptions.
- Tool pinning: each server's tool definitions are pinned on first use in a file beside the
  config, and a changed or new tool is withheld until `mcp-moat pin` accepts it.
  `pinning: block | log | off` per server.
- Audit log: one hash-chained JSON Lines file per session beside the config, recording every
  decision with its rule and reason; arguments as digests by default. `mcp-moat audit`
  checks the chains.
- `mcp-moat bench`: five attacks on fake malicious servers (issue injection, cross-server
  exfiltration, tool poisoning, rug pull, path traversal), each run without and with the
  proxy, with an ordinary task that must keep working.

- Remote servers: a server in the config can have a `url`, reached over Streamable HTTP, with
  `headers` whose `${NAME}` values come from the environment (ADR 0012).
- `--listen host:port` serves clients over Streamable HTTP on a loopback address, with a bearer
  token from `MCP_MOAT_TOKEN`, Host and Origin checks, and one moat session per client
  session.

- `mcp-moat logs` shows audit log entries oldest first across sessions, verifying each log
  as it reads it, with filters by session, server, decision, event and time, and `--json`
  (ADR 0013).

- Secret redaction: known secret formats in what servers send back are replaced with
  `[redacted:<kind>]`, and egress calls whose arguments carry one are refused, asked about or
  logged. Custom patterns, per-kind and per-server opt-outs, and counts in the audit log
  (ADR 0014).
- `mcp-moat bench` has a sixth scenario, `secret-in-output`.

- `ask` mode works for clients on the 2026-07-28 revision: mcp-moat asks with an
  `input_required` result whose state is sealed with an HMAC and bound to the call, its
  arguments and the session. The gateway serves both revisions over stdio (ADR 0015).

- `npm run compare` runs the benchmark's scenarios through five other MCP gateways
  (agentgateway, ContextForge, MCPProxy, Lasso's and Docker's), each in its own container
  with no network, built from a pinned release. Results and the reasoning are in
  docs/benchmark.md and ADR 0016.
- A Docker image with mcp-moat and the filesystem, GitHub and Notion servers (ADR 0022). `init`
  in the image prints a client entry that gives the container only what the config needs.
- `mcp-moat init` writes a config from policy packs for the filesystem, GitHub, Notion and
  Playwright servers (ADR 0020).
- `env` on a server lists the variables meant for it, and keeps them from the other servers
  (ADR 0019).
- Tools can say where their calls send data: `to: { args, trusted, none }`. Calls to trusted
  destinations do not count as egress for the session rule (ADR 0018).
- `npm run replay` plays the 97 ordinary tasks of AgentDojo through mcp-moat and counts how many
  it would stop (ADR 0017).

### Fixed

- In single-server mode, a refusal sent to a 2026-07-28 client lacked `resultType`, so the
  client rejected it.

### Changed

- The question in `ask` mode shows the arguments of the call, not only the name of the tool
  (ADR 0018).
- Moved from `@modelcontextprotocol/sdk` 1.x to the v2 packages, `@modelcontextprotocol/server`
  and `@modelcontextprotocol/client` 2.5.0, pinned (ADR 0011). Behaviour is unchanged, except
  that a stdio line that is not JSON at all is now skipped without a log line.
