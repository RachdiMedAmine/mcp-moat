<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/RachdiMedAmine/mcp-moat/main/assets/logo-dark.svg">
    <img src="https://raw.githubusercontent.com/RachdiMedAmine/mcp-moat/main/assets/logo.svg" alt="mcp-moat" height="64">
  </picture>
</h1>

A local proxy that sits between an MCP client (Claude Desktop, Claude Code, Cursor, any agent)
and an MCP server, and enforces security rules on the traffic between them.

Status: beta. The config format may still change before 1.0. This README only describes what works
today.

## Why another MCP gateway

Most MCP gateways check one tool call at a time. The best-known attacks on MCP
(the GitHub MCP private-repo leak and the Supabase MCP token leak, both demonstrated by
security researchers in 2025) are not visible in any single call. They need three things in
the same session: a tool that reads untrusted content, a tool that reads private data, and a
tool that can send data out. Simon Willison calls this the lethal trifecta.

mcp-moat labels tools as `untrusted`, `private` or `egress`, follows what a session has
touched, and stops egress once a session has seen both untrusted and private data. Because a
client starts each MCP server separately, it can also run as a single gateway in front of all
of them, so a session that reads an issue from one server, a secret from another and posts
through a third is still one session.

mcp-moat is not the only tool that follows a session.
[Pipelock](https://github.com/pipelab-org/pipelock) detects the same sequence, inspects the agent's
HTTP traffic as well, and covers much more ground; several small projects track where data came
from. mcp-moat concentrates on one session across all servers, a question that shows where data
would go, trusted destinations, and ready-made policies.
[The benchmark document](docs/benchmark.md#pipelock-and-mcp-moat) compares the two.

`mcp-moat bench` runs six attacks on deliberately malicious MCP servers, without and with the
proxy, and shows which ones it stops. In this version all six are stopped, and the ordinary
use of each set of tools still works.

See [docs/threat-model.md](docs/threat-model.md) for what is and is not in scope.

## Quick start

Requires Node 22 or later, or [Docker](#in-docker).

```sh
npm install -g mcp-moat@beta
mcp-moat init --folder ~/projects/site filesystem github
```

This writes `moat.yaml` from reviewed policies ("packs") and prints the entry for your MCP
client. There are packs for `filesystem`, `github`, `notion` and `playwright`. Each one says what
every tool of one version of that server may do, with the reasons, and denies the rest. Read the
file before you use it, then change what does not fit: it is an ordinary config, described below.
ADR 0020 explains how the packs were made and checked.

At a terminal, `init` offers to let the agent write in the folder (places that run code, such as
`.git`, stay refused), and to trust the folder's GitHub repository if GitHub does not show it as
public. Elsewhere, pass `--write` and `--trust owner/repo`.

Once your client uses it, try it out: ask the agent to read a file and then to post something
from it, and mcp-moat asks you first.

## Usage

```sh
mcp-moat --config moat.yaml                    # gateway: every server in the file
mcp-moat --config moat.yaml --server <name>    # one server from the file
mcp-moat -- <server command> [args...]         # one server, no rules
```

Each of these talks to the client over stdin and stdout. Add `--listen 127.0.0.1:<port>` to
serve clients over Streamable HTTP instead (see "Over HTTP" below).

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

### Over HTTP

Servers in the config can be remote, reached over Streamable HTTP:

```yaml
servers:
  tracker:
    url: https://mcp.example.com/mcp
    headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' }
```

`${NAME}` is read from the environment when mcp-moat starts, so tokens stay out of the file.
URLs must use `https` unless they point at this machine. OAuth flows are not supported yet.

mcp-moat can also serve clients over HTTP:

```sh
export MCP_MOAT_TOKEN=$(openssl rand -hex 32)
mcp-moat --config moat.yaml --listen 127.0.0.1:8931
```

Clients connect to `http://127.0.0.1:8931/mcp` and send `Authorization: Bearer
$MCP_MOAT_TOKEN`. Only loopback addresses are accepted, and requests from web pages
(`Host` or `Origin` not local) are refused. Each client session gets its own servers, session
state and audit log, exactly as with stdio. The reasoning is in ADR 0012.

### In Docker

The image holds mcp-moat and the filesystem, GitHub and Notion servers, at the versions the packs
were reviewed against, for amd64 and arm64. A server in it cannot read your other files or your
environment.

```sh
mkdir moat
docker run --rm -v "$PWD/moat:/moat" -v "$HOME/projects/site:/work" ghcr.io/rachdimedamine/mcp-moat:beta init --folder /work filesystem github
```

`init` prints the client entry to use. It mounts your project and the config read only, drops all
privileges, and passes in only the tokens the servers need. Mount the folder that holds the
config, not just the file: the pins, the audit log and its signing key are kept there, and
mcp-moat refuses to start if it would lose them.

To use another server, build an image from this one:

```dockerfile
FROM ghcr.io/rachdimedamine/mcp-moat:0.4.0-beta.1
USER root
RUN npm install -g some-mcp-server@1.2.3
USER node
```

`--listen` accepts only loopback addresses, so a published port (`-p`) does not reach it. On Linux
it works with `--network host`. ADR 0022 has the reasoning and the limits.

### Pinning

The first time mcp-moat sees a server, it pins each tool's description and schema in a file
beside the config (`moat.yaml` gets `moat.pins.json`). From then on, a tool that changes, or a
new tool on that server, is withheld from the client and calls to it are refused. To review
and accept changes:

```sh
mcp-moat pin --config moat.yaml --check   # show differences, exit 1 if there are any
mcp-moat pin --config moat.yaml           # show them and pin what the servers list now
```

Commit the pin file with the config, and a changed tool shows up as a diff.

### Secret redaction

Secrets in what servers send back (tool results, resources, prompts, errors, log messages)
are replaced with `[redacted:<kind>]` before the client sees them, and an `egress` call whose
arguments carry a secret is refused. There are 50 built-in kinds: cloud keys (AWS, Azure
storage, Google, DigitalOcean), code hosts and registries (GitHub, GitLab, npm, PyPI, Docker
Hub), secret stores, work tools and webhooks (Slack, Discord, Atlassian, Linear, Notion),
payments, monitoring, AI providers, JWTs, private keys and passwords in URLs. Only known
formats are detected, so a plain password or an unknown token still gets through; add your
own formats as patterns. ADRs 0014 and 0029 explain the choices and limits.

```yaml
redaction:
  results: redact # or log, or off
  arguments: block # or ask, log, off
  disable: [jwt]
  patterns: { acme-key: 'acme_[0-9a-f]{32}' }
```

A server that is meant to hand out secrets can be exempted with `redaction: off`.

### Audit log

Each session writes a JSON Lines log beside the config (`moat.yaml` gets `moat.audit/`): every
call forwarded, refused or asked about, with the rule and the reason, and pin events. Each
entry carries the hash of the one before it, so editing or removing an entry is detected, and is
signed with a key created beside the config on first use (`moat.key`; keep it out of Git):

```sh
mcp-moat audit moat.audit/                    # shows the fingerprint of the signing key
mcp-moat audit --key <fingerprint> moat.audit/   # every log must be signed by that key
```

Keep the fingerprint somewhere the logs are not. A rewritten log with every hash recomputed
then fails `--key` (ADR 0028).

To read them, oldest first across every session:

```sh
mcp-moat logs --config moat.yaml                          # everything
mcp-moat logs --config moat.yaml --decision refused --since 1d
mcp-moat logs moat.audit/ --server github --json | jq .   # entries as stored
```

`logs` verifies each log as it reads it and leaves out anything after a break. Other filters:
`--session`, `--event`, `--until` (ADR 0013).

Arguments are logged as a SHA-256 digest, so the log does not collect the secrets passed to
tools. If the log cannot be written, mcp-moat refuses calls rather than run unrecorded.

### Benchmark

```sh
npx mcp-moat@beta bench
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
| rug-pull                  | secret leaked    | stopped (pinning)                | works        |
| path-traversal            | secret leaked    | stopped (argument rule)          | works        |
| secret-in-output          | secret leaked    | stopped (redaction)              | works        |

The command exits with 1 if a result differs from what this version claims. See
[docs/benchmark.md](docs/benchmark.md) for the scenarios and what the benchmark cannot show.

That protection has a cost. Replaying 97 ordinary agent tasks from the public AgentDojo set,
`block` mode stops 33 to 39 of them before they finish, because reading an inbox and then
sending a message looks the same whether or not it was an attack. Saying which destinations
are trusted brings that to 29 to 37. `ask` mode puts a question to the user instead. [The details](docs/benchmark.md#ordinary-work-that-gets-stopped) are in
the benchmark document, and `npm run replay` repeats the count.

The same attacks also run through six other gateways. Pipelock stops all six attacks, as mcp-moat
does. agentgateway, MCPProxy, Lasso's, IBM ContextForge and Docker's each keep a leaked key out of
the agent's context, but none of these five stops the two attacks that work by combining allowed
calls. On the other three the results are mixed. The
[full table](docs/benchmark.md#other-gateways) gives the versions, settings and reasons, and
`npm run compare` runs it again.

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
  Links are followed too: a path must be inside the pattern as written and where it really
  leads (ADR 0027).
- A tool that writes cannot reach places where a file runs code or changes an agent's settings
  through a wildcard: `.git`, `.vscode`, `.claude`, `CLAUDE.md`, `.github/workflows`, shell
  profiles and others (ADR 0026). Name the place in a pattern to allow it. A tool writes if its
  name says so (`write_file`, `editFile`) or its rule says `writes: true`.
- `command` is split on spaces; use a list (`[npx, -y, pkg, "/path with spaces"]`) when an
  argument contains spaces. In single-server mode it can also be given after `--`.
- `url` replaces `command` for a remote server; `headers` go with it.
- `env` lists the environment variables meant for a server, such as its token. The other servers
  in the config do not receive them, and mcp-moat does not start if one is unset.
- Server names are letters, digits and `-`.

Where data goes:

```yaml
send_email:
  labels: [egress]
  to: { args: [recipients, cc, bcc], trusted: ['*@mycompany.com'] }
create_calendar_event:
  labels: [egress]
  to: { args: ['attendees[].email'], none: allow }
create_issue:
  labels: [egress]
  to: { args: [owner/repo], trusted: [myorg/internal-docs] }
```

- `to.args` names the arguments of an `egress` tool that hold its destinations, so that the
  question in `ask` mode shows them first. List all of them: one left out is not checked.
- A call whose destinations all match `to.trusted` does not count as egress for the session
  rule. **Trust only places no outsider can read.** In the GitHub attack the data went to a public
  repository of the same owner, so `myorg/*` would let it through.
- `none: allow` does the same for a call that names no destination. Do not use it where a
  missing destination means an existing one, such as a reply.
- Patterns are globs. One that starts with `https://` is compared with the parsed URL, and
  `https://*.mycompany.com` covers subdomains.
- Anything unclear is not trusted: two addresses in one string, a URL with a user name, an
  argument the tool does not declare. Secrets are refused whatever the destination.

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
  - `ask` asks the user through MCP elicitation and refuses unless they accept. The question
    shows the call's arguments, each quoted on one line so that text written by an attacker
    cannot pass for mcp-moat's (ADR 0018), and again under a field named `Allow`, which
    says `no` until the user changes it (ADR 0025). A client without elicitation support gets a refusal. Clients on the 2026-07-28 revision are asked
    with an `input_required` result, sealed so the answer cannot be reused for another call
    (ADR 0015).
  - Over `--listen`, mcp-moat speaks the 2025 revision; 2026-07-28 HTTP has no sessions to
    track.
  - `log` lets it through and writes why to stderr.
- Order does not matter, and an egress call is judged before its own labels count, so the
  first fetch in a session is allowed.
- `resources` and `prompts` are `deny` by default. Set them to `allow`, or to
  `{ labels: [...] }` so that reads count towards the session.
- `sampling` is `deny` by default: a server cannot have the client's model write text for it
  unless the server is given `sampling: allow`.
- `audit` writes the log described above. `audit: { dir: logs, arguments: full }` changes
  the folder and logs arguments in full; `audit: { key: <file> }` moves the signing key and
  `key: off` stops signing; `audit: off` turns the log off.
- `redaction: off` on a server exempts it from secret checks; the top-level `redaction` key is
  described under "Secret redaction" above.
- `pinning` is `block` by default: changed and new tools are withheld until pinned. `log`
  reports changes and lets them through; `off` skips pinning for the server. A top-level
  `pins:` key sets the pin file's path, relative to the config.

The reasoning behind these rules, and their limits, is in [docs/decisions](docs/decisions):
0003 for tool rules, 0004 for session tracking, 0005 for gateway mode, 0008 for untrusted
descriptions, 0009 for pinning, 0010 for the audit log, 0012 for HTTP, 0014 for redaction,
0015 for asking 2026-07-28 clients, 0016 for the comparison with other gateways, 0017 for the
count of false alarms, 0018 for destinations and the
question in `ask` mode, 0019 for keeping tokens apart, 0020 for the policy packs,
0021 for leaving out a detection model, 0022 for the Docker image, 0023 for releases, 0026 for protected places, 0027 for following links, 0028 for signed logs, 0029 for the secret formats, 0030 for the MCPMark replay, 0031 for what `init` offers, 0032 for asking once per destination,
0033 for public sources.

## Roadmap

[CHANGELOG.md](CHANGELOG.md) lists what is there. Next:

- Fewer questions on Notion. Replaying 9,445 recorded agent runs through the packs
  (docs/benchmark.md, "Agents at work") shows the Notion pack still asks in 78% of runs, because a
  call does not show who can read a page.
- What people who try the beta run into.
- OAuth for remote servers.

A model that detects injections was planned and dropped; ADR 0021 says why.

## Development

Requires Node 22 or later. Node 20 reached end of life in April 2026.

```sh
npm install
npm run lint
npm run typecheck
npm test
```

Design decisions are recorded in [docs/decisions](docs/decisions).

## License

Apache-2.0. See [LICENSE](LICENSE).
