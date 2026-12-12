# 23. Releases

Date: 2026-12-12

Status: accepted

## Context

mcp-moat goes out as an npm package and a Docker image. People are asked to put it between their
agent and their tokens, so they should be able to check where a release came from, and a stolen
credential should not be enough to publish one. The owner decides about every release.

## Decisions

**A version tag starts a release.** The workflow checks that the tag, `package.json` and the
changelog agree, runs all of CI, and tests the image on amd64 and arm64 before pushing it.

**No npm token exists.** npm trusts the workflow by its repository and file name (trusted
publishing), and records which commit a version was built from. The workflow can only stage a
version. It becomes public when the owner approves it on npm with a second factor.

**The first version is published by hand**, because npm can only trust a workflow for a package
that exists. It is the one version without a record of its build. Until then the npm job is
skipped.

**The image goes out when the tag is pushed**, with a signed statement of the commit and workflow
that built it, and a list of what it contains. GitHub's registry has no step like npm's staging.

**The GitHub release is a draft** until the owner publishes it.

**Pre-releases have their own channel:** `@beta` on npm and `:beta` for the image. The first
version is 0.3.0-beta.1. v0.1 and v0.2 were milestones in the repository and were never published.

**Actions and base images are pinned** by commit and digest, as in CI.

## Rejected

- **An npm token in the repository's secrets.** It works for the first version too, but anyone who
  gets it can publish.
- **Letting the workflow publish directly.** Whoever can push a tag could then release.
- **Publishing from the owner's machine every time.** Users would have to take its state on trust.

## Consequences

- Someone who can push a tag can still publish an image. A rule on the repository that limits who
  may create `v*` tags reduces that to the owner.
- Updating the pinned versions is manual work.
