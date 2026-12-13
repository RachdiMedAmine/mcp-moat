# 25. The question is a form

Date: 2026-12-13

Status: accepted. Adds to ADR 0018.

## Context

ADR 0018 made `ask` mode show where a call goes and what it holds. mcp-moat put that text in the
message of an MCP elicitation, with an empty form.

Claude Code 2.1.346 shows only the first three lines of that message, at every window size tried:

```
mcp-moat is holding a call to issues__post_comment.

issue: 42
… (+4 more lines)
```

The text that would be posted and the reason were hidden, and the user was still asked to accept
or decline. The tests did not notice, because the protocol carried the full question. A recorded
session in the real client did.

## Decision

**The form has one field, and its description repeats what is sent and why.** Claude Code shows
a field's description in full. The message is unchanged, for clients that show all of it.

**The field is called `Allow`, and is filled in with `no`.** With an empty form, Claude Code starts
on Decline. With a field it starts on the field, and Enter moves from there to Accept. Pressing
Enter twice without reading would then let the call out, so the filled-in answer has to be the
safe one. Allowing a call now takes two steps, and refusing it still takes one.

**Accept lets the call through only if the field does not disagree.** An accept without the
field counts, as before, since a client may ignore the form. An accept with anything but `yes`
in the field is a refusal.

## What was tried

In Claude Code, with a real agent each time:

| Form                         | Text shown in full | Enter, Enter |
| ---------------------------- | ------------------ | ------------ |
| Empty, as before             | no                 | refuses      |
| A field filled in with `yes` | yes                | allows       |
| A field filled in with `no`  | yes                | refuses      |

A message of three long lines did not work either: each line is cut at the window's width.

## Rejected

- **A required field with no value.** It is as safe, but a client that ignores the form could then
  never allow a call.
- **Shortening the message.** A client may show the message and not the field's description.

## Consequences

- A client that shows both repeats the text.
- A client that fills in defaults without showing the form sends `no`, so it refuses every call.
  That is the safe side, but it needs the field to be shown.
- Other clients have not been tried with the form. The same check belongs in each release: run
  the question in the real client and look at it.
