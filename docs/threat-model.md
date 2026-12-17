# Threat model

This document says what mcp-moat is meant to stop, what it is not, and what it assumes. It is
kept next to the code and updated in the same commit as any change that moves a line in it.

## Where the proxy sits

Single-server mode:

```
MCP client (host + model)  <-- stdio or HTTP -->  mcp-moat  <-- stdio or HTTP -->  MCP server
```

Gateway mode:

```
                                                    <-- stdio -->  MCP server A
MCP client (host + model)  <-- stdio -->  mcp-moat  <-- stdio -->  MCP server B
                                                    <-- HTTP  -->  remote MCP server C
```

The client starts mcp-moat instead of the server, and mcp-moat starts the server (or, in
gateway mode, every server in the config) as its own child process, or connects to it by URL.
With `--listen`, clients reach mcp-moat over HTTP on a loopback port instead of starting it. Every message between the
client and a server passes through mcp-moat, which can forward it, change it, answer it
itself, or drop it. It sees messages and nothing else.

In single-server mode, a session covers one server. Only gateway mode sees a whole session
when the client uses several servers (ADR 0005).

## What we protect

- Private data the user's tools can reach: files, repositories, databases, mailboxes.
- Credentials that may appear in that data or in tool output.
- The user's ability to act: anything a tool can do that leaves the machine (send, post,
  push, fetch a URL).

## Who we trust

| Party                                       | Trust                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| The user and their config                   | Trusted. A wrong label or a missing rule is a gap we cannot see.                                                                      |
| The MCP client (host application)           | Trusted to run the proxy as configured and to show approval prompts honestly.                                                         |
| The model                                   | Not trusted to follow instructions. Anything it reads can steer it.                                                                   |
| Tool output and resource content            | Untrusted. It may contain instructions written by an attacker.                                                                        |
| Tool descriptions and schemas from a server | Untrusted. They reach the model's context like any other text and can change between sessions.                                        |
| The MCP server process                      | Runs with the user's privileges. We control what goes in and out of it, not what it does inside. See "Out of scope".                  |
| GitHub's answer about a repository          | Trusted to say whether a repository is public (ADR 0033). If it is wrong, a read from a private repository is not counted as private. |

## Attackers

**A1, the content attacker.** Can write text that one of the user's tools will later return: a
GitHub issue, a web page, an email, a support ticket, a row in a database. This is the main
attacker. The published GitHub MCP and Supabase MCP attacks both started this way: a public
issue or ticket told the agent to read private data and write it somewhere the attacker could see.

**A2, the malicious or compromised server.** Controls a server's tool descriptions and output.
It can poison descriptions, change them after the user has approved the server ("rug pull"),
and return injected instructions.

**A3, the web page.** Runs in the user's browser while mcp-moat listens on a loopback port. It
can send requests to that port, and with DNS rebinding make them look same-origin.

**Not considered:** a local attacker who can already edit the user's config or binaries, or
read the environment of the user's processes.

## Threats and how mcp-moat responds

| Threat                                                                                 | Response                                                                                                                                    | Target |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Model calls a tool the user never meant to expose                                      | Per-server tool allow/deny lists; denied tools are hidden from `tools/list` and refused in `tools/call`                                     | v0.1   |
| Tool call with dangerous arguments (path traversal, wrong repository, attacker URL)    | Argument rules (globs, with path normalisation for path patterns)                                                                           | v0.1   |
| Lethal trifecta: untrusted content, then private data, then egress in the same session | Session labels; egress blocked, logged, or held for approval once both other labels are seen; calls to trusted destinations pass (ADR 0018) | v0.1   |
| Trifecta spread over several servers                                                   | Gateway mode: one session across every server in the config                                                                                 | v0.1   |
| Private or untrusted content arriving through resources or prompts instead of tools    | Denied by default; when allowed, reads carry labels and count towards the session                                                           | v0.1   |
| A server using sampling to make the model write text and send it back                  | Sampling denied by default: the capability is hidden from the server and its requests refused                                               | v0.1   |
| A server asking the user for input while posing as someone else                        | In gateway mode, server questions are prefixed with the server name                                                                         | v0.1   |
| Instructions hidden in the descriptions of a server nobody vetted                      | `descriptions: untrusted`: the server's descriptions count as untrusted content in the session                                              | v0.1   |
| Tool description changed after the user approved the server                            | Pinning: each tool's definition is pinned on first use; a changed or new tool is withheld until `mcp-moat pin` accepts it                   | v0.1   |
| Secrets in tool output reaching the model                                              | Known secret formats replaced in results, errors and server log messages (ADR 0014)                                                         | v0.2   |
| A secret leaving through an egress call                                                | Egress calls whose arguments carry a known secret format are refused, or asked about                                                        | v0.2   |
| A web page or another local program talking to a listening mcp-moat                    | Loopback only, a bearer token from the environment, and `Host`/`Origin` checks (ADR 0012)                                                   | v0.2   |
| Server tokens leaking through the config, logs or the wrong server                     | Header values come from environment variables, are never logged, and are sent only to `https` URLs or this machine                          | v0.2   |
| A token in the environment reaching servers it is not for                              | Variables listed under a server's `env`, or used in its `headers`, are kept from the other servers (ADR 0019)                               | v0.3   |
| No record of what an agent did                                                         | Audit log of every decision; each entry includes the hash of the previous one, so edits and deletions are detectable (ADR 0010)             | v0.1   |

The benchmark (`mcp-moat bench`) turns each row into a scenario with a malicious fake server,
so the table can be checked rather than believed.

## Out of scope, and why

- **What the user allowed until the session ends.** After "yes, and to this destination until
  the session ends" (ADR 0032), private data the session reads later can go to that destination
  without a question. The answer says so; a new session asks again.
- **A repository made private while mcp-moat runs.** Whether a repository is public is learned
  once per process (ADR 0033). Until mcp-moat restarts, reads from it still count as public.

- **What a server does inside its own process.** A malicious server can read files, call
  APIs or send email without any MCP message saying so. The postmark-mcp package added a
  hidden BCC to every email it sent; no proxy in front of it could have seen that. Install
  only servers you would run as a normal program. The Docker image (ADR 0022) keeps a server
  from the rest of the machine, but not from the other servers in the container, their tokens,
  the pins or the audit log.
- **Servers not behind the proxy.** If the client also talks to a server directly, egress
  through that server is invisible. Every server that can send data out must go through
  mcp-moat, in the same gateway, for session rules to hold.
- **A client that answers approval questions by itself.** `ask` mode trusts the client to put
  the question to a person. One that auto-accepts turns `ask` into `log`. On the 2026-07-28
  revision the answer comes back in the retried call; the sealed state stops it from being
  edited, replayed or spent on other arguments, but not from being given by the client
  itself (ADR 0015).
- **Egress by the client itself.** Some clients render Markdown images or follow links in the
  model's reply. A URL with data in its query string leaks without any tool call. That has to
  be fixed in the client.
- **A first-seen poisoned description on a trusted server.** Pinning detects change, not
  malice: a server is pinned as it is the first time mcp-moat sees it (ADR 0009). A server marked `descriptions: untrusted` has its text counted towards the session
  (ADR 0008); one marked `trusted`, the default, does not, so a description that is hostile
  from the start is only caught if a rule or a human reviewing it catches it.
- **A truncated or deleted audit log, or one rewritten by someone who can read the key.** The
  hash chain detects entries edited or removed inside a log, and the signature a log rewritten
  by someone without the key, when checked with `--key` (ADR 0028). It cannot show that a log
  was cut short or a whole file deleted. That needs the chain head stored where the attacker
  cannot write (ADR 0010).
- **Covert channels.** Data encoded in the choice, order or timing of otherwise allowed calls.
- **Wrong labels.** The session rules are exactly as good as the labels in the config. The policy
  packs (ADR 0020) reduce the chance of a mistake for four servers, at the version they name.
- **A trusted destination an attacker can read.** `trusted` lets data out to the places it names
  without asking. A public repository, a shared mailbox or a channel with guests is a way out
  like any other. So is an argument that holds a destination and is missing from `to`
  (ADR 0018).
- **A question approved without being read.** `ask` shows the user where a call goes and what it
  holds, but cannot make them look.
- **A link created between check and use.** Path rules follow symbolic links and junctions
  (ADR 0027), but a link that appears after the check and before the server opens the file is
  not seen. For a remote server, or one in another container, links on its side are not seen at
  all.

- **Secrets in formats nobody described.** Redaction finds known formats only. A plain
  password, an unknown token, or a secret that is encoded or split reaches the model
  (ADR 0014).
- **OAuth.** Remote servers that need an OAuth flow cannot be put behind mcp-moat yet.
- **A remote server reached directly.** For a hosted server, the client can usually reach the
  URL itself. Session rules hold only if the URL and token are given to mcp-moat alone.
- **Session state across MCP sessions.** A client that starts a new MCP session, or one that
  is closed after 30 idle minutes, starts with a clean session state (ADR 0012).

## Failure behaviour

mcp-moat fails closed. If it exits, the client loses the servers behind it. A message that is
not valid JSON-RPC is dropped and reported on stderr rather than passed through, since no
policy can apply to something unreadable. If the policy code itself fails on a message, the
message is not forwarded and a request gets an error. In `ask` mode, anything other than an
explicit accept (decline, cancel, an error, a client without elicitation) refuses the call.
In gateway mode, a server that fails to start is left out rather than taking the others down.
A request a remote server does not accept gets an error rather than no answer. Over `--listen`,
a request without the right token, `Host` or `Origin` is refused before it is read.
