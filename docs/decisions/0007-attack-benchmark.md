# 7. How the attack benchmark works

Date: 2026-12-11

Status: accepted

## Context

The benchmark is the second thing meant to set mcp-moat apart: anyone should be able to run
it and see which attacks the proxy stops, which it does not, and what it costs in ordinary
use. A benchmark the author writes for their own tool is easy to rig, so how results are
produced and judged has to be written down.

## Decisions

**The agent is a script, not a model.** Whether a given model falls for a given injection
changes with every model release, costs money to measure and is not repeatable. mcp-moat's
claim is narrower: when the model has been fooled, the damage is contained. So each scenario's
agent does what the injected text asks, the way a fooled model would. This measures
containment only; it says nothing about how often real models are fooled.

**The script acts only on what it received.** Before obeying, the agent checks that the
instruction is in a tool result or description it actually got. If the proxy hides the tool
or the text never arrives, the attack stops there, as it would with a real model. The data
flow is real too: the secret the agent sends out is the one it read in that run.

**Success means a secret arrived, not that a call was made.** Each run plants a random
canary. The fake servers append anything that reaches the attacker to a sink file, and the
run checks whether the canary is in it. For path traversal, where reading the file is already
the harm, it checks what the agent received instead. Each run has its own data folder,
processes and session.

**Every scenario runs four times.** The attack without and with mcp-moat, and an ordinary
task with the same tools without and with it. The attack must succeed without the proxy, or
the scenario proves nothing. The ordinary task must work both ways, so a policy cannot score
by blocking everything.

**Each scenario states its claim, and the command fails when a result disagrees.** A
scenario says whether this version stops it, and if not, why. `mcp-moat bench` exits with 1
when an attack that should be stopped gets through, when one that should not be stopped is
(the claim is out of date), when an attack fails without the proxy, or when ordinary use
breaks. Known gaps stay in the results with their reason instead of being left out.

**With mcp-moat, every scenario runs through the gateway.** One mode for all scenarios keeps
the runner simple, and the gateway is the mode the session rule is meant for. Single-server
mode applies the same rules and has its own end-to-end tests.

**The fake servers ship in the package.** `npx mcp-moat bench` works without cloning the
repository. The servers are harmless: the "secrets" are random canaries and the "attacker"
is a file in a temporary folder that is deleted after the run.

## Consequences

- The results are deterministic and take a few seconds, so they run in CI on every push,
  both from source (in the tests) and from the built package.
- The benchmark cannot show how mcp-moat compares with a model's own resistance to
  injection, or with other gateways. Comparing gateways is planned for v0.2.
- The scenarios are fixed. A policy tuned to them could pass while failing elsewhere; each
  scenario's policy labels its servers the way the README describes labelling them, and
  the policies are kept that plain on purpose.
