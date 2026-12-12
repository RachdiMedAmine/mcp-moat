# 17. Measuring how often ordinary work is stopped

Date: 2026-12-12

Status: accepted

## Context

The benchmark (ADR 0007) shows that mcp-moat stops six attacks and lets six short, ordinary
tasks through. Those tasks were written for the benchmark, so they say little about normal
use. The session rule is coarse by design: after one read of an inbox, every email sent in
that session completes the trifecta, whoever it goes to. A rule that stops too much ordinary
work gets switched off, and then protects nobody.

Before deciding how much finer the rules need to be (ADR 0004 left labels that depend on
arguments for later), we need to know how often this happens.

## Decisions

**Replay the ordinary tasks of AgentDojo.** [AgentDojo](https://github.com/ethz-spylab/agentdojo)
is a published test set for agents, made by researchers at ETH Zurich and licensed under MIT.
Version v1.2.2 of its task set has 97 user tasks over 74 tools: email, calendar and files,
travel booking, banking, and Slack with web pages. Each task comes with the tool calls that
solve it. Somebody else chose the tasks, anyone can repeat the count, and no model is needed.

**Record once, replay without Python.** `bench/replay/export.py` runs each task in AgentDojo
and writes the calls and their results to `bench/replay/tasks.json`, after AgentDojo has
checked that the calls solve the task. `npm run replay` starts a server that plays those
results back, puts mcp-moat's gateway in front of it, and makes the calls. A call that reaches
the server changed or out of order fails the run. So does a task that fails with no proxy.

**Labels are written first, from the tools' descriptions.** Labels decide the outcome, so they
could be tuned until the numbers look good. `bench/replay/labels.ts` was written from the names
and descriptions of the tools, without reading the tasks' calls, and committed with this record
before the first replay. If a label turns out to be wrong, the correction is a later commit
that says so.

**Doubtful labels are counted both ways.** Whether booking a hotel sends data out is a matter
of judgement. Such labels are marked as doubtful, and every task is replayed without them and
with them. The truth for a careful user lies between the two.

**What is counted.** In `block` mode: the tasks that end early because a call was refused. In
`log` mode: every call that would have been stopped, which is also the number of questions
`ask` mode puts to the user. And the results in which redaction changed something.

**The numbers are published whatever they are,** in `docs/benchmark.md`.

## Rejected

- **Using mcp-moat for a few days and counting.** One person's habits, not repeatable, and the
  logs would hold that person's data. Trying it in a real client is still worth doing, to
  find problems of use rather than to count.
- **Writing our own ordinary tasks.** We would write the ones we know will pass.
- **Letting a model solve the tasks.** It costs money, varies from run to run and mixes the
  model's mistakes with the proxy's.

## Consequences

- The recorded calls are the shortest way to solve each task. A model explores: it makes more
  calls, and each can add a label or be stopped. The real rate is likely higher.
- Some recorded messages hold a placeholder such as `<summary>` instead of real text, so a
  secret an agent would have copied into a message is not seen.
- Each task is its own session. A client that keeps one connection open for days collects
  labels from every task before (ADR 0004), and stops more.
- All of a suite's tools are served by one server. The session rule is the same however the
  tools are spread over servers.
- AgentDojo also has attacks. They are not replayed here.
