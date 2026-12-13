# 24. A website

Date: 2026-12-13

Status: accepted

## Context

The README only helps people who already know what MCP is. The project needs a page that shows
someone in a minute what mcp-moat does and whether they need it, and documentation that is easier to
search than one long file.

## Decisions

**It lives in `website/`, with its own `package.json`.** Documentation then changes in the same
commit as the code. Nothing in the folder is part of the npm package or the Docker image, and the
root linter and compiler leave it alone.

**The stack is Next.js, Fumadocs, coss ui and Motion.** Fumadocs gives navigation and search without
a server. coss ui (MIT) is copied into `components/ui`, so a component can be changed instead of
worked around. Both are built on Base UI. The output is static files, for GitHub Pages.

**What the site claims is checked.** The version and changelog are read from the repository. The
build fails if the comparison table disagrees with `bench/compare/results.json`, and a test loads
every complete example config with mcp-moat's own loader and compares the question shown in the quick
start with the one the code writes. The benchmark page draws its tasks and attack runs from
`bench/replay/results.json`. The figures on the home page, and why 122 attack runs get out, are
still copied by hand from `docs/benchmark.md`.

**It has a dark and a light version, and dark is the default.** Both come from two sets of colours
in `app/global.css`, and the `inverse` class turns one section to the other set. In both, yellow
marks what a session has seen or stopped and red marks data that got out, with a shape or a word
beside it.

**It says when mcp-moat is not needed, and what it costs.** The home page asks three questions and
tells people to leave if the answer is no, and shows how often ordinary work is stopped.

**It is published by hand.** The workflow builds the site for every change, and deploys only when the
owner starts it. Before the first release the install commands on it would fail.

## Consequences

- There is a second set of dependencies to keep up to date.
- The README and the site overlap. The README stays the short version for people on GitHub.
