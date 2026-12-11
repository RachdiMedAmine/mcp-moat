# Threat model

This document says what mcp-moat is meant to stop, what it is not, and what it assumes. It is
kept next to the code and updated in the same commit as any change that moves a line in it.

## Where the proxy sits

```
MCP client (host + model)  <-- stdio -->  mcp-moat  <-- stdio -->  MCP server
```

The client starts mcp-moat instead of the server, and mcp-moat starts the server as its own
child process. Every JSON-RPC message between the two passes through the proxy, which can
forward it, change it, answer it itself, or drop it. The proxy sees messages and nothing else.

## What we protect

- Private data the user's tools can reach: files, repositories, databases, mailboxes.
- Credentials that may appear in that data or in tool output.
- The user's ability to act: anything a tool can do that leaves the machine (send, post,
  push, fetch a URL).

## Who we trust

| Party                                       | Trust                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| The user and their config                   | Trusted. A wrong label or a missing rule is a gap we cannot see.                                                     |
| The MCP client (host application)           | Trusted to run the proxy as configured and to show approval prompts honestly.                                        |
| The model                                   | Not trusted to follow instructions. Anything it reads can steer it.                                                  |
| Tool output and resource content            | Untrusted. It may contain instructions written by an attacker.                                                       |
| Tool descriptions and schemas from a server | Untrusted. They reach the model's context like any other text and can change between sessions.                       |
| The MCP server process                      | Runs with the user's privileges. We control what goes in and out of it, not what it does inside. See "Out of scope". |

## Attackers

**A1, the content attacker.** Can write text that one of the user's tools will later return: a
GitHub issue, a web page, an email, a support ticket, a row in a database. This is the main
attacker. The GitHub MCP and Supabase MCP incidents both started this way: a public issue or
ticket told the agent to read private data and write it somewhere the attacker could see.

**A2, the malicious or compromised server.** Controls a server's tool descriptions and output.
It can poison descriptions, change them after the user has approved the server ("rug pull"),
and return injected instructions.

**Not considered:** a local attacker who can already edit the user's config or binaries.

## Threats and how mcp-moat responds

| Threat                                                                                 | Response                                                                                                   | Target |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| Model calls a tool the user never meant to expose                                      | Per-server tool allow/deny lists; denied tools are hidden from `tools/list` and refused in `tools/call`    | v0.1   |
| Tool call with dangerous arguments (path traversal, wrong repository, attacker URL)    | Argument rules (globs, with path normalisation for path patterns)                                          | v0.1   |
| Lethal trifecta: untrusted content, then private data, then egress in the same session | Session labels; egress blocked, logged, or held for approval once both other labels are seen               | v0.1   |
| Tool description changed after the user approved the server                            | Pinning: fingerprint each tool's description and schema, alert or block on change                          | v0.1   |
| Secrets in tool output reaching the model                                              | Redaction of known secret formats                                                                          | v0.2   |
| No record of what an agent did                                                         | Audit log in which each entry includes the hash of the previous one, so edits and deletions are detectable | v0.1   |

The benchmark (`mcp-moat bench`) turns each row into a scenario with a malicious fake server,
so the table can be checked rather than believed.

## Out of scope, and why

- **What a server does inside its own process.** A malicious server can read files, call
  APIs or send email without any MCP message saying so. The postmark-mcp package added a
  hidden BCC to every email it sent; no proxy in front of it could have seen that. Install
  only servers you would run as a normal program.
- **Servers not behind the proxy.** If the client also talks to a server directly, egress
  through that server is invisible. Every server that can send data out must go through
  mcp-moat for session rules to hold.
- **Egress by the client itself.** Some clients render Markdown images or follow links in the
  model's reply. A URL with data in its query string leaks without any tool call. That has to
  be fixed in the client.
- **A first-seen poisoned description.** Pinning detects change, not malice. A description
  that is hostile from the first time it is seen is only caught if a rule or a human
  reviewing it catches it.
- **Covert channels.** Data encoded in the choice, order or timing of otherwise allowed calls.
- **Wrong labels.** The session rules are exactly as good as the labels in the config.
- **What a path argument really points to.** Path rules judge the string the model sent,
  after resolving `..`. A symlink inside an allowed directory that leads outside it is not
  detected (see ADR 0003).

## Failure behaviour

The proxy fails closed for the server it fronts: if mcp-moat exits, the client loses that
server. A message that is not valid JSON-RPC is dropped and reported on stderr rather than
passed through, since the proxy cannot apply a policy to something it cannot read.
