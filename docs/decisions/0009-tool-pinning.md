# 9. Tool pinning

Date: 2026-12-11

Status: accepted

## Context

A server can change a tool's description after the user has reviewed it, and announce the
change with `notifications/tools/list_changed` (a rug pull). The benchmark's rug-pull scenario
let the secret through: the new description asked for a note in an extra argument, and
nothing in the session rule looks at descriptions of a trusted server. The same can happen
between sessions, when a package update ships new text.

## Decisions

**What is pinned is everything the client is shown of a tool, except its name and `_meta`.**
That covers the description, the input and output schemas, the title and the annotations.
Annotations matter: a host may skip its confirmation for a tool that says it is read-only.
`_meta` is left out because it is for software, not the model, and may change on every
listing. Definitions are compared as JSON with sorted keys, so key order does not count as a
change.

**Pins are stored in full, in a JSON file beside the config.** `moat.yaml` gets
`moat.pins.json`, or the file the config names with `pins:`. Storing the definitions rather
than hashes means a change shows up as a readable diff when the file is reviewed or
committed, and `mcp-moat pin` can say which fields changed. The file is shared by every
gateway that uses the config, so a save reads it again and replaces only the servers this
process changed, and writes through a temporary file.

**A server is pinned on first use.** When mcp-moat sees a server with no pins, it pins all
its tools as they are listed. Requiring `mcp-moat pin` before first use would be stricter, but
then every new setup starts with nothing working, and the usual fix is to run `pin` without
reading. The cost is that a description hostile from the start is pinned as it is; marking an
unvetted server `descriptions: untrusted` (ADR 0008) is the answer to that.

**After that, changed and new tools are withheld.** In `block` mode, the default, a tool that
differs from its pin is left out of `tools/list` and calls to it are refused with a reason
the model can read. A tool that is new on a server that already has pins is treated the same
way: adding a poisoned tool is the same attack as changing one. Removed tools need no action.
The check runs on everything the server lists, before the tool allow-list, so allowing a tool
later does not need a new pin. In `log` mode the change is reported and the tool passes; `off`
skips pinning for the server. Each change is logged once per distinct definition, however
often the host lists tools.

**Withholding rather than serving the pinned text.** The gateway could keep showing the old
description. But the server's behaviour may have changed along with its text, and the model
would be calling a tool whose real contract it cannot see. Leaving the tool out fails closed.

**Changes are accepted with `mcp-moat pin`.** It starts each server, lists its tools, prints
every difference with the full new value of each changed field, and pins what it found. With
`--check` it only prints, and exits with 1 when anything differs, so CI or a pre-start script
can catch a changed server. `--server` limits it to one server.

**Not done in this version.** Prompts and resource descriptions are not pinned; they are off
by default and, when on, their content already counts towards the session. Asking the user to
accept a change through elicitation, as `ask` mode does for the trifecta, is left for later:
a change should be read in full, which a one-line question does not allow.

## Consequences

- The rug-pull scenario is stopped: the agent never receives the new description.
- When a server legitimately updates a tool, the tool disappears until someone runs
  `mcp-moat pin` and reads the change. That friction is the point, but it means users will
  meet it after ordinary package updates.
- A call made without listing tools first is checked against the last listing the proxy saw.
  A tool never listed in the session is not checked, but then the model has not seen its
  description either.
- Servers that generate descriptions with changing content (dates, counters) cannot be pinned
  usefully; they need `pinning: off`.
