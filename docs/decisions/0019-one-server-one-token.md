# 19. A token reaches only the server it is for

Date: 2026-12-12

Status: accepted. Narrows ADR 0002, under which every server gets the whole environment.

## Context

Servers read their tokens from environment variables. mcp-moat passes its own environment on to
every server it starts (ADR 0002), because a short allow-list would break servers without saying
why. With one server per proxy that was harmless. In gateway mode it means that the GitHub token
is also in the environment of the browser server and of anything else in the config, each with
its own dependencies that could be compromised.

## Decision

A server can list the variables that are meant for it:

```yaml
github:
  command: github-mcp-server stdio
  env: [GITHUB_PERSONAL_ACCESS_TOKEN]
```

- The other servers in the config do not get a variable listed this way, unless they list it too.
- The same goes for variables used in a remote server's `headers`.
- A listed variable that is unset or empty stops mcp-moat at start, with a message that names
  it. Otherwise the server would start and fail later in its own way.
- Everything else is passed on as before.

## Rejected

- **Passing only listed variables.** Safer, but a missing `HTTPS_PROXY` or `SystemRoot` breaks a
  server in ways that are hard to trace back to the config. It would also break every config
  written so far.
- **Writing tokens in the config.** The file is meant to be read, shared and committed.

## Consequences

- A token that no server lists still reaches all of them.
- Servers run as the same user. One that is malicious can still read files that hold tokens, or
  look at other processes. This keeps tokens out of places they have no reason to be; it does
  not isolate servers from each other.
