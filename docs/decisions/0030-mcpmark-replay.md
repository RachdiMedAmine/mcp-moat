# 30. Measuring interruptions on recorded agent runs

Date: 2026-12-16

Status: accepted. Adds to ADR 0017.

## Context

ADR 0017 counted how often the session rule stops ordinary work by replaying AgentDojo's 97
tasks. Those are mostly email, calendar, Slack and banking tasks, where one look at an inbox
brings in private data and strangers' text at once. Most people who try mcp-moat are developers
whose agents use GitHub, files and a browser, and AgentDojo says little about them. Its calls
are also the shortest solution to each task, while a model explores.

The packs (ADR 0020) are what new users start with, so they are what to measure.

## Decision

**Replay MCPMark's published runs through the packs.** [MCPMark](https://github.com/eval-sys/mcpmark)
is a benchmark of ordinary tasks on real MCP servers, made by others. Its authors published every
run they recorded, under the MIT licence: 24 models, up to four runs each, on GitHub, the file
system, Notion and Playwright, which are four of mcp-moat's five packs. That is 9,445 runs of real
models doing tasks somebody else chose, including the wrong turns a model takes. None contains an
attack, so every objection is a false alarm, or at least a question a careful user would answer
yes to.

- `bench/mcpmark/export.py` downloads the runs from a fixed revision of the dataset and keeps each
  run's tool calls, in order, with their arguments: no prompts, model text or tool results. Long
  strings are cut to 4,000 characters, and the account names in recorded file paths are replaced
  with `user`. The result is committed as `bench/mcpmark/runs.json.gz`.
- `npm run replay:mcpmark` judges every call with the code the gateway runs for a tool call (the
  server's policy, then the session guard and the secret check), in the same process. Starting
  mcp-moat for each of 9,445 runs would take hours. To show that this is the same as the real
  thing, a sample of runs from each setup is also played through the gateway and its audit log,
  and any difference fails the run.
- Labels are the packs' own, written before this replay existed. Nothing in a pack was changed
  for it.

**The packs are newer than the servers MCPMark recorded.** GitHub's server moved from 0.15.0 to
2.3.0 and Notion's from 1.9.1 to 2.6.2, and some tools were merged or renamed: `create_issue` is
now `issue_write`, a Notion database query is now `API-query-data-source`. A recorded call to an
old name is judged as a call to the tool that does the same work today (`bench/mcpmark/renames.ts`).
Without that, those calls would be refused as unknown tools and never reach the session rule,
which would make the numbers look better than they are.

**Setups.** Each pack as `mcp-moat init` writes it. Two more, each changing one thing a user is
told they can change:

- GitHub with the run's own repository trusted, as the pack's comment suggests for a private
  repository of one's own.
- The file system with writes allowed by a path rule, since the pack is read only and most
  MCPMark file tasks write.

**What is counted** is as in ADR 0017: runs that `block` mode would end, and questions `ask` mode
would put. A call refused by a pack's rules (a denied tool, a path) is counted apart: the agent
gets an error and carries on, which a session refusal does not change.

## Rejected

- **SWE-chat**, a dataset of real developers' sessions. Only 1.4% of its tool calls go to MCP
  servers, most of them servers without a pack, and downloading it needs an account that agrees
  to its terms.
- **Writing coding tasks ourselves**, for the reason in ADR 0017.
- **Running models on MCPMark's tasks.** It costs money and varies from run to run; the published
  runs are fixed and anyone can check them.
- **Adding the old tool names to the packs.** The packs describe the servers people install today.

## Consequences

- MCPMark's tasks each start a fresh session on one server. A session that spans several servers,
  or a long one, collects more labels and stops more.
- Tool results are not kept, so the replay says nothing about redaction of results. The secret
  check on what goes out still runs, on arguments up to 4,000 characters.
- MCPMark's tasks were written to be hard. Many end in a write, which is where the session rule
  acts, so a day of ordinary use may have a lower share of interrupted work. The share of runs
  that succeeded is reported apart for that reason.
- The renames are a judgement, written from the servers' tool lists. They are in one file, and a
  run without them is one edit away.
