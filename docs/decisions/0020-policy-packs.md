# 20. Policy packs and `mcp-moat init`

Date: 2026-12-12

Status: accepted

## Context

mcp-moat protects what is labelled, and labelling is work. GitHub's server offers 94 tools with
every toolset on. It is also easy to get wrong: in the replay of AgentDojo's attacks, 27 runs got
through because one tool out of 74 lacked a label (`docs/benchmark.md`). The servers' own hints
do not fill the gap. `readOnlyHint` says nothing about who wrote the text a tool returns.

## Decisions

**A pack is a reviewed policy for one server at one version.** It is a YAML file in `packs/`:
the server's entry in a config, with comments that give the reasons. The first four are
filesystem, GitHub, Notion and Playwright. The command in the pack starts exactly the version that
was reviewed, and for GitHub the exact image.

**A pack decides about every tool by name.** `packs/record` starts the real servers offline and
writes down the tools they offer. A test fails if a pack leaves one out, names one that does not
exist, allows a tool that changes something without the `egress` label, or names a destination
argument the tool lacks. The few exceptions are listed in the test. Tools in a later version are
denied until someone looks at them.

**`mcp-moat init` copies packs into a config.** The result is an ordinary file that the user
owns, comments included. It never overwrites a file, and it prints the variables to set and the
entry for the client.

**Packs use `ask`.** The replay shows that `block` stops a third of ordinary tasks
(ADR 0017), and these servers are used for that kind of work. `block` remains the default for a
config that does not say (ADR 0018).

How the labels were chosen:

- **When in doubt, a read is both `untrusted` and `private`.** One GitHub tool reads public and
  private repositories alike, and a local file may be a download. Names count too: those of
  branches, labels and files are chosen by other people. This is the lesson of the 27 runs.
- **What can do lasting harm is denied:** running code, uploading local files, reading live
  secrets, starting workflows, changing protection settings. Writing local files is denied as
  well, with a comment that shows how to allow it.
- **Nothing is trusted.** Only the user knows which repository no outsider can read.

Two details came from reading the servers:

- GitHub's `pull_request_review_write` and `discussion_comment_write` have methods that ignore
  `owner` and `repo` and act on an id alone. With only `owner/repo` as the destination, a call
  with a trusted repository and a foreign id would pass. The packs list the id as a destination,
  so such a call never does.
- `browser_click` and `browser_press_key` send data as surely as typing does: they submit forms
  and choose links.

## Rejected

- **Referring to a pack from the config** (`use: github`). Shorter, and fixes to a pack would
  reach everyone. But the policy in force would no longer be in the file the user reads, and an
  update of mcp-moat could change what an agent may do.
- **Generating labels from the servers' hints, or with a model.** A wrong label fails silently.
- **Asking questions on the terminal.** The file itself explains the choices better, and a
  command without questions can be scripted and tested.
- **Adding a pack to an existing config.** It would mean rewriting a file that holds someone's
  decisions. The files in `packs/` can be copied by hand.

## Consequences

- A config made by `init` does not follow changes to the packs.
- A session that reads one local file and then uses the browser or writes to GitHub asks about
  each such call. That is the cost of labels that assume the worst, and the first thing to look
  at if users switch questions off.
- `npx` pins the server's version, not the versions of what it depends on. The Docker image does
  (ADR 0022).
- The packs were checked by starting the servers with made-up tokens and no network. Their tools
  were listed and refused as expected. The GitHub pack was then tried with a real token on two
  test repositories: an issue and a private file were read, a comment waited for an answer both
  times, and a secret was redacted on the way in and refused on the way out. The other GitHub
  tools, and the Notion pack, have not been used against real accounts.
