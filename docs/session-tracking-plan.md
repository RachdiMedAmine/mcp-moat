# Session tracking: plan

Status: draft for the owner to decide on. Nothing here is implemented. Once the open
questions are settled, the answers become ADRs and this file is removed.

## Goal

Within one session, remember which labels (`untrusted`, `private`, `egress`) the tools used so
far carry. Once both `untrusted` and `private` have been seen, an `egress` call is blocked or
logged according to `session.trifecta` (`block | log` in v0.1, `ask` in v0.2).

This is the feature that sets mcp-moat apart, so the owner writes it. Claude writes the
plumbing around it (marked below) and the tests and benchmark scenarios that check it.

## Where it plugs in

The proxy already has the hook it needs. `runProxy` passes every message through an
`Interceptor` (`fromClient`, `fromServer`), which can forward a message, rewrite it, or answer
it itself. The policy layer is one such interceptor (`src/enforce.ts`). Session tracking is a
second one, placed after the policy so it only sees calls the policy allowed.

A split that keeps the core easy to test and to explain:

- `src/session.ts` (owner): a plain state object with no I/O. Something like
  `observe(tool, labels)` and `checkEgress(tool, labels) -> decision`. All the rules live
  here and can be tested with tables of call sequences.
- An interceptor adapter (owner, small): reads `tools/call` requests and responses, looks up
  the tool's labels, calls the state object, and turns a refusal into the same `isError`
  result the policy uses.
- Plumbing (Claude, on request): a `compose(...interceptors)` helper in `src/proxy.ts`, a
  `labelsOf(tool)` method on `ServerPolicy`, the `session` key in the config schema, and an
  end-to-end fixture server with one tool per label.

## Decisions to make

Each has a recommendation; the owner decides.

### 1. A session spanning several servers

The typical trifecta crosses servers: a web or GitHub server brings in untrusted text, a
filesystem server reads private files, a mail server sends. But an MCP client starts each
stdio server separately, so with today's CLI each server gets its own mcp-moat process, and
no process sees the whole session.

- **A. Per server only.** A session is one proxied connection. Exact, no shared state, no
  races. Misses trifectas that cross servers. It still catches both reference incidents: the
  GitHub MCP attack (public issue, private repo, pull request) and the Supabase MCP attack
  (ticket text, token table, write back) each happened inside a single server.
- **B. Shared state between proxies.** Each proxy reports labels to a shared store (a small
  local daemon, or a file with locking). Keeps each proxy transparent. Needs a way to decide
  which connections belong to the same session (the client's process ID is the only signal,
  and a heuristic), and has a race when two proxies act at the same moment.
- **C. One proxy in front of all servers.** mcp-moat starts every server in the config and
  presents itself to the client as a single MCP server, with tool names prefixed by server.
  All state is in one process and exact. But the proxy becomes a protocol endpoint, which
  ADR 0002 avoided: it has to merge `initialize` capabilities, tool, resource and prompt
  lists, notifications and pagination across servers.

Recommendation: A for v0.1, with the state object written so that the store behind it can be
swapped. Document the cross-server gap in the threat model, and decide between B and C for
v0.2 once the benchmark shows how much it matters.

### 2. When a label is recorded

- **On the call.** A tool's labels count as soon as the call is forwarded. Simple, and there
  is no window where a private read is in flight while an egress call slips past.
- **On a successful result.** More accurate (a failed read brought nothing in), but needs
  call-to-response tracking and leaves a race between concurrent calls.

Recommendation: on the call. A failed call producing a false positive is the safe mistake.

### 3. Order

Is `untrusted, private, egress` treated differently from `private, untrusted, egress`?
Recommendation: no. Both are dangerous: in the second, the private data is already in the
model's context when the injected instructions arrive. The state is a set of labels seen.

### 4. A tool with several labels

A `fetch` tool is both `untrusted` (brings in pages) and `egress` (the URL can carry data). An
`execute_sql` tool can be all three. Questions:

- Does a call to such a tool count its own labels before the egress check? Recommendation:
  check first, then record, so the first call to `fetch` in a clean session is allowed.
- A tool with all three labels makes the session egress-blocked after its first use. That is
  correct for the Supabase case but makes the tool usable once. Argument-dependent labels
  (a `SELECT` is not egress; a fetch to an allow-listed domain is not egress) would fix this;
  recommendation: leave them for v0.2 and say so in the README.

### 5. What else brings content in

Tool results are not the only way untrusted text arrives: `resources/read`, `prompts/get`
and sampling results do too. Recommendation: tools only in v0.1, with the gap written down.

### 6. Session lifetime

Recommendation: the session is the stdio connection, with no reset and no persistence. A
user who wants a clean session restarts the client's connection to the server.

### 7. What `log` mode does before the audit log exists

Recommendation: write a structured line to stderr now, and move it to the audit log when that
lands. The decision record should include the labels seen and which tools contributed them,
so the user can tell why it fired.

### 8. What the model is told when egress is blocked

Recommendation: the same `isError` result as the policy, naming the tools that brought in
untrusted and private data, for example "this session has read untrusted content
(get_issue) and private data (get_file_contents); egress (create_pull_request) is blocked".
It explains the refusal without giving an injected instruction a way around it.

## Known limits to state honestly

- The rules are as good as the labels. An unlabelled tool counts as nothing.
- Egress through a server that is not behind mcp-moat, or by the client itself (rendering
  an image URL), is invisible.
- With option A, a trifecta across servers is not caught.

## Later: `ask` mode (v0.2)

`ask` holds an egress call until the user approves it through MCP elicitation. Two things to
design then:

- The interceptor contract is synchronous today, which keeps message order simple. Waiting
  for an answer needs an asynchronous path that does not hold up unrelated messages.
- The 2026-07-28 MCP protocol moves server-to-client requests such as elicitation into
  "input required" tool results that the client answers by retrying the call. The SDK this
  project uses (1.x) implements up to 2025-11-25. `ask` will need to work with both, or the
  project moves to the v2 SDK packages first.

## How it will be tested

- Unit tables in `test/session.test.ts`: sequences of `(tool, labels)` and the expected
  decision for each step, in both modes.
- An end-to-end test with a fixture server exposing `read_issue` (untrusted),
  `read_secret` (private) and `post_comment` (egress), replaying the GitHub MCP attack
  order. The same fixture becomes the first benchmark scenario, run with and without the
  proxy.
