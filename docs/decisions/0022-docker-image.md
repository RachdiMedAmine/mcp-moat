# 22. A Docker image that contains the servers

Date: 2026-12-12

Status: accepted

## Context

mcp-moat controls what goes in and out of a server, not what the server does inside its own
process. A server it starts runs as the user, and can read their files and environment and use
their network. A container narrows that.

The servers have to be in the same container. mcp-moat starts them as child processes, and the
packs start them with `npx` or `docker run`. Neither works well in an image: `npx` asks the npm
registry about a version even when it is installed, so every start needs the network, and
`docker run` needs the Docker socket.

## Decisions

**One image: mcp-moat and the servers the packs are written for.** The npm servers come from a
lockfile in `docker/servers`, so their dependencies are fixed too, which `npx` does not do. The
GitHub server is copied from the image the pack names, by digest. A test fails if the image and
the packs name different versions. For another server, build an image `FROM` this one.

**`init` knows it runs in the image.** There it writes commands that start the installed
servers, and prints a client entry with the right `docker run` arguments. The rules are the same
as outside.

**The printed entry gives the container as little as the config needs.**

- The only folders it sees are the one with the config and, for the filesystem pack, the
  project, read only.
- Only the variables the servers list are passed in.
- The root file system is read only, and all capabilities are dropped. mcp-moat runs as a user
  without privileges.
- With the filesystem pack alone there is no network.
- The config file is mounted read only on top of its folder, so that a server cannot loosen the
  rules for the next session.

**Losing the pins is an error.** If only the config file is mounted, pins and audit log would
vanish with the container, and each start would trust whatever the servers offer. `/moat`
belongs to root, so the audit log cannot be created and mcp-moat refuses to start.

**stdio is the way in.** `--listen` stays on loopback (ADR 0012), which a published port cannot
reach. On Linux, `--network host` makes it work.

## Rejected

- **Mounting the Docker socket** so that each server gets its own container. It would separate
  the servers from each other, but whoever controls the socket controls the machine.
- **Only mcp-moat in the image.** Smaller, but servers would be downloaded at each start.
- **Including Playwright.** Chromium is large, and its sandbox
  needs privileges the entry above takes away. The browser pack works outside the image.
- **Accepting `--listen 0.0.0.0` in the container.** It would make `docker run -p` work, and
  would put the token on the network in the clear as soon as someone publishes the port on more
  than this machine.

## Consequences

- The servers share the container with each other and with mcp-moat, as one user. A malicious one
  can read the others' tokens, and can change the pins and the audit log. It cannot reach the
  rest of the machine.
- A server that needs the network has all of it. Docker has no setting that limits it to one host.
- With `audit: off`, mounting only the config file is not refused; mcp-moat then says at each
  start that it could not save the pins.
- On Linux the files in the config folder belong to user 1000 unless `--user` says otherwise.
- The image is not published yet. That comes with the beta, and has to include the license of
  the GitHub server, which its own image leaves out.
