# 32. Asking once per destination

Date: 2026-12-16

Status: accepted. Changes ADR 0004 and ADR 0018.

## Context

In `ask` mode mcp-moat asked about every call that could carry data out once the session had read
untrusted and private data. On MCPMark's recorded runs (ADR 0030), GitHub runs that were asked
anything got 5.4 questions on average and Notion runs 11.4, some over a hundred. Most were the
same answer to the same question: yes, the agent may write to the repository, or the page, it is
working on. A user who answers the same question twenty times stops reading it, which is worse
than not asking.

An approval covered one call with those exact arguments (ADR 0015), so there was no way to say
"this place is fine for now".

The Notion pack named no destinations, because a call does not show who can read a page. So even
a rule like that would have had nothing to hold on to.

## Decision

**A third answer.** When mcp-moat can read every destination of a call clearly (ADR 0018), the
question offers `yes, and to this destination until the session ends` besides `no` and `yes`. The
form is still filled in with `no` (ADR 0025).

- The answer holds for calls to the same server with the same set of destinations, by any tool.
  `issue_write` and `add_issue_comment` to `me/notes` are the same place.
- It lasts until the session ends and is never written anywhere. A new session asks again.
- It lifts the session rule only. A secret in the arguments is still asked about or refused
  (ADR 0014), and so is a call that names another destination as well.
- It is not offered when a destination is unclear, missing, or in an argument the tool does not
  declare: one destination could then be passed off as another.
- The audit log records the answer, so `mcp-moat logs` shows which calls went through on it.

**Destinations for Notion.** Every write tool of the Notion pack names where it writes: a page,
block, database or data source, by ID. They are not trusted by default; the user can add IDs. An
ID covers new pages under that page and text added to it, but not blocks or pages inside it,
which have IDs of their own.

**Fields of one object as alternatives.** Notion gives a new page's parent as one object holding
`page_id` or `database_id`, and a `type` naming which. A rule that names two or more fields of the
same object, without lists on the way, now reads whichever the object holds. The object may hold
nothing else, except a `type` that names a field present; anything else makes it unclear, since it
could be a destination the rule does not know.

## Rejected

- **Remembering per tool.** "Allow `API-patch-block-children` for the session" would allow every
  page, including one published on the web.
- **Remembering across sessions.** A standing approval is a `trusted` entry, which the user writes
  into the config knowing it lasts.
- **Making the third answer the default.** Pressing Enter must not let anything out (ADR 0025).
- **Re-asking when the session reads more private data.** The question would come back on almost
  every call, which is what this decision is meant to stop. The user allowed a place, not a piece
  of data.

## Consequences

- On MCPMark's runs, with the user choosing the third answer each time it is offered, GitHub goes
  from 5,994 questions to 2,163, and most runs asked anything get exactly one. Notion goes from
  22,220 to 9,745, and runs with six questions or more from 1,218 to 543. The share of runs asked
  at least once does not change; that is not what this does.
- Once a place is allowed, private data read later in the session can go there without a
  question. The answer's wording says so ("until the session ends").
- A model that spells an ID differently (Notion accepts IDs with or without dashes) gets a new
  question. That costs a question, never a leak.
