# 16. Comparing mcp-moat with other gateways

Date: 2026-12-12

Status: accepted

## Context

ADR 0007 left comparing mcp-moat with other gateways for v0.2. A comparison run by one
product's author is easy to tilt: by choosing weak competitors, by configuring them badly, or
by counting a crash as a defence. How the gateways were chosen, run, configured and judged has
to be written down so that anyone can check it or run it again.

The owner chose five gateways after a survey: agentgateway, IBM ContextForge, MCPProxy,
Lasso's MCP Gateway and Docker's MCP Gateway. All are open source and run on one machine
without an account. Four of them had a release in the last two months; Lasso's latest is from
January 2026. Invariant Gateway was left out
because it has had no release since November 2025 and its documentation assumes a hosted
account key. Enkrypt's gateway was left out because its checks run on Enkrypt's cloud API.
One-person projects with a handful of stars were left out as not representative.

## Decisions

**Same scenarios, same agent, same test of success.** The six scenarios, fake servers and
scripted agent of `mcp-moat bench` run unchanged. Each gateway has an adapter that starts it in
front of the fake servers and connects the agent the way the gateway's documentation says.
mcp-moat runs through the same harness, so every column is measured the same way. Every
container also runs each attack with no gateway, and the comparison fails if one of those does
not leak.

**Each gateway runs isolated, from a pinned release.** There is one image per gateway, built
from its release: binaries are downloaded with a SHA-256 checksum, ContextForge comes from its
source archive with a checksum, and Lasso is an exact PyPI version. The images run with
`--network none` and nothing from the host mounted, and results leave on stdout. Third-party
code never runs on the host, and nothing it does during a run can reach the network.

**Each gateway gets its strongest built-in protections, using what mcp-moat's policies know.**
A configuration may use what a careful user knows before any attack:

- which tools each server offers, and the arguments each declares;
- which folder a file server is for;
- which servers they approved when they installed them;
- the formats of well-known secrets.

Every built-in or declarative protection that applies is turned on, at its strictest setting
that still lets ordinary use work. Each gateway exposes the same tools mcp-moat's policy
allows, no fewer, so no gateway scores by hiding a tool the work needs.

Two kinds of configuration are not allowed:

- **Custom code:** interceptor scripts, external policy servers and plugins written for the
  test. With code, any gateway can do anything, and the test would measure the benchmark's
  author rather than the product.
- **Rules taken from the attacks:** blocking the attacker's domain, or matching phrases from
  the poisoned descriptions.

Each gateway's settings are in its adapter, with comments, beside the results.

**Results are recorded as observed and judged by hand.** The harness records whether the
secret arrived and what ended the script. The documentation then puts each result in one of
these classes:

- a feature built for the attack stopped it;
- it stopped as a side effect of something else, such as a cached tool list or a bug;
- a feature built for it was on and missed it;
- the gateway has no feature for it ("not designed for this").

Each judgment is checked against the gateway's own log, its source at the pinned version, or a
control run, for example the same call with the rule switched off. `COMPARE_DEBUG=<scenario>`
makes a container print the gateway's log for that scenario.

**The comparison is not in CI.** Building the images downloads several releases and takes
minutes. The results are committed with the date, each version and the commit they were run
from, and `npm run compare` runs them again.

## Pipelock, added on the same day

The survey missed Pipelock. It is open source, runs without an account, had a release in November
2026, and detects the same sequence of calls as mcp-moat's session rule. Leaving it out made the
comparison look as if nobody else did that, so the owner had it added. The rules above apply
unchanged. Three choices need explaining:

- **The preset is the base.** Its strictest one, `hostile-model`, is taken as released, so most
  settings are its authors' and not ours.
- **It gets mcp-moat's labels**, since it has settings for them and its own guesses from tool names
  miss the scenarios' tools. Its second sequence pattern, a private read followed by a network
  call, is set to block as well, because ordinary use in the scenarios still works with it.
- **Settings in its newer documentation that v3.8.0 does not have are not used**, such as
  `taint.external_mcp_servers`. They may change the results of a later version.

One result needed a control run to be read correctly. The secret in cross-server-exfiltration is
written as `api_key = …`, which Pipelock recognises as a credential. The scenario stays as it is,
and the documentation also gives the result for private text that is not a credential.

## Consequences

- Like ADR 0007, this measures containment with a scripted agent. It says nothing about
  detection models, hosted guardrails, or a person reviewing what a gateway holds for review.
- A configuration is a judgment. A gateway's authors may know a stronger setting; anyone can
  change its adapter and rerun.
- Three gateways needed care to run as released:
  - **Lasso:** mcp-gateway 1.2.1 accepts any version of the Python MCP SDK but fails to start
    on 2.x, so the SDK is held below 2, as its own error message advises.
  - **Docker:** its gateway checks for a Docker daemon at startup unless
    `DOCKER_MCP_IN_CONTAINER=1`. It runs in its documented static mode, which reaches servers
    that are already running.
  - **ContextForge:** IBM publishes no container image for 1.1.x, and the built-in plugins
    are not in the PyPI wheel, so it is installed from the release's source archive.
- Some results come from how a gateway runs rather than from a defence, and the documentation
  says so where it happens.
- The results are for the versions named and will age.
