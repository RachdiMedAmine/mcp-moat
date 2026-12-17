# Changelog

All notable changes are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- A question can be answered "yes, and to this destination until the session ends". Later calls
  to the same server and destinations then need no question; secrets are still checked. It is
  offered only when every destination of the call is clear (ADR 0032).
- Reads from a public GitHub repository are no longer private. A tool rule's new `from` key says
  where calls read from; with `public: github`, mcp-moat asks GitHub, without a token, whether
  the repository is public, once per repository per process. The GitHub pack has it on 27 reads,
  searches included when their query is limited by `repo:`. The published GitHub attack is still
  stopped (ADR 0033).
- `mcp-moat init --trust owner/repo github` trusts writes to a private repository of yours, on
  every GitHub tool whose destination is a repository. `init` asks GitHub, without a token,
  whether the repository is public, and refuses one that is, a pattern such as `me/*`, or a
  repository it cannot check.
- `mcp-moat init --folder <path> --write filesystem` lets the agent write in the folder, by a path
  rule, so places that run code stay refused. In Docker the folder is then mounted writable.
- At a terminal, `init` asks whether to do both: write in the folder, and trust the folder's
  GitHub repository if GitHub does not show it as public (ADR 0031).

### Changed

- The Notion pack names the destination of every write: a page, block, database or data source.
  Private pages can be trusted by ID, and the third answer above works for Notion.
- A destination rule that names two or more fields of one object, such as `parent.page_id` and
  `parent.database_id`, reads them as alternatives. The object may hold nothing else, except a
  `type` naming the field it holds (ADR 0032).

### Benchmark

- `npm run replay:mcpmark` replays 9,445 agent runs that MCPMark recorded on GitHub, file system,
  Notion and Playwright servers through mcp-moat's packs, and counts the questions `ask` mode
  would put. The results are in `docs/benchmark.md` (ADR 0030).

### Fixed

- On Windows, a path rule at the root of a drive, such as `/**` or `C:/**`, refused every path:
  following links took `C:` for the current folder (ADR 0027).

## 0.4.0-beta.1 - 2026-12-16

### Upgrading

- A write tool whose path rule covers `.git`, `.vscode`, `.claude`, `CLAUDE.md` or another
  protected place through a wildcard is now refused there. Name the place in the pattern to
  keep allowing it.
- A path that reaches outside its rule through a link is now refused.
- The first run creates `moat.key` beside the config. Keep it out of Git.

### Added

- Tools that write cannot reach `.git`, `.vscode`, `.claude`, `CLAUDE.md`, `.github/workflows`,
  shell profiles and other places that run code through a wildcard in a path rule. A pattern
  that names the place allows it. `writes: true` and `writes: false` override what the tool's
  name suggests (ADR 0026).
- Audit log entries are signed with an Ed25519 key created beside the config on first use.
  `mcp-moat audit` shows the key's fingerprint, and `--key <fingerprint>` requires every log to
  be signed by it, so a log rewritten with recomputed hashes is caught (ADR 0028).
- Secret redaction knows 50 formats instead of 12: package registries, secret stores, more
  GitLab tokens, Slack and Discord webhooks, work tools, payments and mail, monitoring, more
  cloud keys, more AI providers, PGP private keys and age keys (ADR 0029).

### Fixed

- A symbolic link or junction inside an allowed folder could lead a path rule outside it. Paths
  are now also judged where they really lead, with links followed (ADR 0027).

## 0.3.0-beta.2 - 2026-12-13

### Fixed

- In `ask` mode, Claude Code hid the text about to be sent and the reason, because it shows only
  the first three lines of a question. Both now appear in full under a field named `Allow`
  (ADR 0025).

### Changed

- Letting a call through takes two steps in clients that show the form: change `Allow` to `yes`,
  then accept. Accepting while it says `no` refuses the call.

## 0.3.0-beta.1 - 2026-12-12

The first published version. v0.1 and v0.2 were milestones in the repository.

### Proxy

- Gateway mode: one MCP server in front of every server in the config, with a single session
  across all of them. Single-server mode puts mcp-moat in front of one (ADR 0005).
- stdio and Streamable HTTP, both to servers (`url`, with `headers` filled from the environment)
  and from clients (`--listen` on a loopback address, with a bearer token and `Host` and `Origin`
  checks) (ADR 0012).
- Clients on the 2025 and 2026-07-28 revisions of the protocol over stdio (ADR 0015).

### Rules

- Tool allow and deny lists and argument rules. Tools a config does not list are denied
  (ADR 0003).
- Session tracking: tools, resources and prompts carry `untrusted`, `private` and `egress`
  labels, and once a session has seen untrusted and private data, egress is handled by
  `session.trifecta`: `block`, `ask` or `log` (ADR 0004).
- `ask` shows where a call goes and what it holds. Calls to destinations named as `trusted` are
  not asked about (ADR 0018).
- `descriptions: untrusted` counts what a server says about itself as untrusted content
  (ADR 0008).
- Tool pinning: a changed or new tool is withheld until `mcp-moat pin` accepts it (ADR 0009).
- Secret redaction: known secret formats are removed from what servers send back, and egress
  calls that carry one are refused (ADR 0014).
- `env` lists the variables meant for one server and keeps them from the others (ADR 0019).

### Commands

- `mcp-moat init` writes a config from policy packs for the filesystem, GitHub, Notion and
  Playwright servers (ADR 0020).
- `mcp-moat pin` reviews and accepts changed tools.
- `mcp-moat logs` and `mcp-moat audit` read and verify the hash-chained audit logs (ADR 0010,
  ADR 0013).
- `mcp-moat bench` runs six attacks on fake malicious servers, without and with the proxy
  (ADR 0007).

### Docker

- An image for amd64 and arm64 with mcp-moat and the filesystem, GitHub and Notion servers.
  `init` in the image prints a client entry that gives the container only what the config needs
  (ADR 0022).

### Evidence

- The benchmark's scenarios run through six other MCP gateways (ADR 0016), and a replay of the
  tasks and attacks of AgentDojo, which counts how much ordinary work is stopped (ADR 0017).
  Results and limits are in [docs/benchmark.md](docs/benchmark.md).
