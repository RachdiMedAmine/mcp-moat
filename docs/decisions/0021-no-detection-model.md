# 21. No injection-detection model

Date: 2026-12-12

Status: accepted. Closes the idea ADR 0008 left open for v0.3.

## Context

The roadmap listed an optional model that reads tool output and scores how likely it is to
contain an injected instruction. ADR 0008 pointed to it as the place for recognising hostile
tool descriptions.

## Decision

mcp-moat will not include one.

- **The session rules do not need it.** They treat everything from an untrusted source as
  possibly hostile, so it does not matter whether an injection is recognised. A model's score
  could only relax that, which lets through every injection it misses, or add more questions
  to a tool whose main cost is already the number of questions (ADR 0017).
- **It can be worded around.** Someone who writes an injection can try it against a public
  model until it passes. The rules cannot be argued with.
- **It would change what mcp-moat is.** A local model brings a large download and a native
  runtime into a small proxy. A hosted one sends the user's private tool output to a third
  party.

## Rejected

- **Only marking suspicious text in the log or the approval question.** Harmless when it is
  right, but a question without the mark would look safer than it is.

## Consequences

- A hostile description on a server marked `trusted` is still caught only by a person reading
  it or by the rules it runs into, as the threat model says.
- Someone who wants a detector can run one as another proxy in front of or behind mcp-moat.
