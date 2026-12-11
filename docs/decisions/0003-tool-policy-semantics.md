# 3. Tool policy semantics

Date: 2026-12-11

Status: accepted

## Context

v0.1 needs per-server rules for which tools may be used and with which arguments. Several
behaviours could reasonably go either way, and each changes what a user gets from a short
config.

## Decisions

**Unlisted tools are denied unless the server says `unlisted: allow`.** Listing tools makes
an allow-list. The alternative, allowing anything not denied, means a server update that adds
a tool silently widens what the agent can do. Failing closed costs a little setup effort; the
error the model sees names the tool, so a missing entry is easy to spot.

**Denied tools are hidden from `tools/list` and refused at `tools/call`.** Hiding keeps the
model from planning around a tool it cannot use and keeps a hostile tool description out of
its context. Refusing the call as well is needed because a client may call a tool it was
never shown (or cached from an earlier list).

**A refused call gets a normal tool result with `isError: true`, not a JSON-RPC error.**
Hosts pass tool results to the model and often turn JSON-RPC errors into a generic failure.
With a readable result, the model can tell the user why it stopped. The text starts with
"Blocked by mcp-moat" so it is not mistaken for the server's own error.

**Argument rules are globs on top-level arguments.** A value must be a string, or an array of
strings that all match. A missing argument, or one of another type, fails the rule: the server
would fill in a default or interpret the value in a way the rule never saw.

**Patterns that look like paths are matched as paths.** A pattern starting with `~/`, `/` or a
drive letter is expanded (`~` to the home directory) and resolved; the argument is resolved the
same way before matching. So `~/projects/../.ssh/id_rsa` is judged as `~/.ssh/id_rsa`, and a
harmless `projects/../projects/a` is accepted. Relative values are resolved against the
proxy's working directory, which the server inherits. Matching is case-insensitive on Windows.
Other patterns are plain globs where `*` does not cross `/`, so `myorg/*` allows `myorg/api`
but not `myorg/api/extra`. Both kinds match dotfiles: a rule on a directory covers everything
in it.

**A command in the config and one after `--` is an error.** Otherwise it would be unclear which
binary a policy is attached to.

**Server names are 1-32 letters, digits or `-`.** Gateway mode (ADR 0005) prefixes tool names
with the server name and a double underscore, and splits them again on the way in.

**Resources, prompts and sampling are denied unless a server allows them,** like unlisted
tools. ADR 0004 explains why they matter to the session.

## Consequences and known limits

- Path rules see the string the model sent, not the file system. A symlink inside an allowed
  directory that points outside it is not detected. Resolving symlinks with `realpath` would
  close this for local paths, but only when the proxy and server see the same file system.
- A server that does not expand `~` will open a literal `./~/...` path that the rule judged as
  the home directory. Path patterns should use absolute paths for such servers.
- Characters with glob meaning (`(`, `[`, `{`) in the home directory or in an absolute pattern
  are interpreted as glob syntax. Escaping the literal part of a pattern would fix this.
- Only top-level arguments can have rules. Nested values (an object with a `url` field inside)
  need a path syntax for rules, left for later.
- A refused call is refused before the session sees it, so it never counts towards the
  trifecta (ADR 0004).
