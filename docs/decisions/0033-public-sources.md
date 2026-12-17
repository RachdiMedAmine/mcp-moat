# 33. Reads from public repositories are not private

Date: 2026-12-16

Status: accepted.

## Context

The GitHub pack labels every read as both untrusted and private, because one tool reads public and
private repositories alike (ADR 0020). So in any session that reads GitHub, every write afterwards
is asked about. That is right for a private repository and wrong for a public one: an open-source
maintainer who reads an issue and answers it has read nothing private, yet is asked every time.

Trusting a repository as a destination (ADR 0031) only helps where the repository is private.
Most people who would try mcp-moat on GitHub work in public repositories at least some of the
time.

## Decision

A tool rule can say where its calls read from, and how to learn whether that is public:

```yaml
get_file_contents:
  labels: [untrusted, private]
  from: { args: [owner/repo], public: github }
search_issues:
  labels: [untrusted, private]
  from: { args: [owner/repo], search: query, public: github }
```

- **What it changes.** When every source of a call is public, the call's `private` label is
  dropped for that call. `untrusted` stays, because anyone can also write in a public
  repository. Nothing else changes.
- **How mcp-moat learns it.** `public: github` asks GitHub's API about the repository without a
  token, so it sees what a stranger sees. 200 means public; anything else, including a failure,
  means the labels stand. The answer is kept for the life of the process. A failure is tried
  again after a minute. This is the only network call mcp-moat makes itself; it sends the
  repository's name to GitHub, which the GitHub server is about to receive anyway.
- **Searches.** `search` names an argument holding a GitHub search query. Its `repo:` qualifiers
  are its sources. A query with `OR`, `NOT`, brackets or a qualifier that widens it (`org:`,
  `user:`), or with no `repo:` at all, keeps both labels.
- **Unclear calls keep their labels**: an argument the tool does not declare, a repository name
  that is not one plain `owner/name`, a source that is not a string.
- **Which tools.** In the GitHub pack, the 27 reads whose result for a public repository is public.
  Left out are tools that return what is not public even there: draft releases
  (`list_releases`), security alerts and advisories, collaborators, rulesets, and `get_me`.

## Rejected

- **Trusting reads from a private repository as not untrusted.** A private repository can hold
  text written by strangers: a private copy or fork of a public project, vendored dependencies,
  issues copied in. MCPMark's repositories are exactly that. Trusting a destination is safe, but
  trusting who wrote what was read is not.
- **Asking GitHub with the user's token**, which would tell private from missing. mcp-moat would
  have to hold a secret meant for one server.
- **A list of public repositories in the config.** Nobody can list every public repository an
  agent may read. The list would be wrong in the dangerous direction as soon as one was made
  private.

## Consequences

- The published GitHub attack is still stopped: it reads a public issue (untrusted, no longer
  private), then a private repository (private), then writes to a public one. A test plays it
  through the GitHub pack.
- MCPMark's repositories are private, so this changes nothing on its recorded runs as they are.
  Replayed as if each run's repository were public, the share of GitHub runs asked anything goes
  from 54% to 13%. What still asks there is mostly searches without `repo:`, and `get_me`.
- A repository made private during a session is still taken as public until mcp-moat restarts.
  A repository made public later is taken as private until then, which only costs questions.
- With no network, or past GitHub's limit of 60 unauthenticated requests an hour, every read
  keeps both labels, as before.
