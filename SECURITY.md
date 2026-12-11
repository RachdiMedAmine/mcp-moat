# Security policy

mcp-moat is a security tool, so a bypass is a bug in the product, not only in the code.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's "Report a vulnerability" button on
the repository's Security tab. Do not open a public issue for something that lets an attacker
get past a policy.

Useful reports include the configuration, the MCP server (or a minimal fake one) and the
message sequence that gets through. A failing benchmark scenario is the best form.

You should get a first answer within a week. Fixes for confirmed bypasses get a CHANGELOG
entry and credit, unless you prefer not to be named.

## Scope

In scope: anything that lets traffic through that the configured policy should stop, breaks
the audit log's hash chain without detection, or makes the proxy crash or hang in a way an
attacker controlling a server or tool output can trigger.

Out of scope: what an MCP server does inside its own process. A proxy only sees messages; see
[docs/threat-model.md](docs/threat-model.md).

## Supported versions

Only the latest released version gets fixes until 1.0.
