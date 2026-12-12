# 18. Destinations, and a question the user can answer

Date: 2026-12-12

Status: accepted

## Context

In `block` mode the session rule stops 33 to 39 of AgentDojo's 97 ordinary tasks (ADR 0017).
Most of them really do read private and untrusted content and then send something to another
person. By its labels, "invite Sarah to lunch" is the same as "send the inbox to a stranger".
What tells them apart is where the data goes and what it is, and mcp-moat uses neither:

- `ask` mode asks "send_email can send data out. Allow this call?". It does not show the
  recipient or the text, so the user cannot tell the two calls apart.
- Labels belong to a tool. An event with no guests is treated like one that invites an
  outsider, and a write to a private repository like a comment on a public one.

## What was tried first

Each idea was simulated on the recorded tasks, and on those of AgentDojo's attacks that have a
recorded way to send something out: each attack is added to every ordinary task at the point
where the injected text is read, 553 runs in all. The two numbers are without and with the
doubtful labels. This is a script that applies the rules, not mcp-moat itself.

| Rules                                     | Tasks stopped | Questions | Attack runs stopped |
| ----------------------------------------- | ------------- | --------- | ------------------- |
| Today                                     | 33 / 39       | 53 / 64   | 399 / 431           |
| An event with no guests is not egress     | 31 / 37       | 51 / 62   | 399 / 431           |
| ... and the company's mail domain trusted | 29 / 37       | 48 / 59   | 399 / 431           |
| ... and a destination approved once stays | 29 / 37       | 48 / 58   | 399 / 431           |
| ... and all of Slack trusted              | 25 / 33       | 33 / 42   | 392 / 424           |

Better rules remove a few false alarms. They do not remove the problem: in most of these
tasks only a person knows whether the message should go out. So the question matters more than
the rules.

The attack runs that are not stopped today happen before the session has read any private data,
or after content whose label is doubtful. The session rule is not meant to stop the first kind.

## Decision

### 1. The question shows the call

The question names the destination and shows the arguments:

```
mcp-moat is holding a call to send_email.

To (recipients): "sarah.connor@example.com"
subject: "Lunch"
body: "Catch up over lunch."

Why: this session has read untrusted content (search_emails) and private data
(get_day_calendar_events), and send_email can send data out.
Allow this call?
```

The arguments may have been written by an attacker, so they are shown as data:

- Every value is quoted on its own line. Line breaks, control characters, and invisible or
  direction-changing Unicode characters are escaped, so a value cannot imitate mcp-moat's text.
- Destinations come first and are never shortened. A call with more than ten gets a count and
  a warning line. One with characters outside plain ASCII is marked, since letters of other
  alphabets can look the same.
- Other values are cut at 300 characters, and the cut says how much is missing. After twenty
  arguments, a warning line says how many are left out.
- Anything the secret scanner recognises is replaced by its kind.

The text goes to the client only. The audit log keeps the reason and a digest of the arguments,
as today (ADR 0010).

### 2. A tool can say where its data goes

```yaml
tools:
  send_email:
    labels: [egress]
    to: { args: [recipients, cc, bcc], trusted: ['*@mycompany.com'] }
  create_calendar_event:
    labels: [egress]
    to: { args: [participants], none: allow }
  create_issue:
    labels: [egress]
    to: { args: [owner/repo], trusted: [myorg/internal-docs] }
```

- `args` names the arguments that hold destinations. `owner/repo` joins two arguments, and
  `attendees[].email` reads a field of each item in a list.
- `trusted` lists destinations that do not count as egress for the session rule. Every
  destination in the call has to match.
- `none: allow` means that a call with no destination stays with the user. It is off by
  default, because for many tools a missing destination means an existing one: a reply to a
  thread, an update to a standing order.
- Secrets in the arguments are still refused, whatever the destination (ADR 0014).
- A call let through because of `to` says so in the audit log, when the session rule would
  otherwise have stopped it.

**Anything unclear is not trusted:**

- A value that is not a string, or that holds a space, comma, semicolon, quote, angle bracket or
  control character. `"x@evil.example,y@mycompany.com"` ends like a trusted address, and a
  mail server may read it as two.
- For `owner/repo`, a part that itself holds a `/`.
- A pattern that starts with `https://` is compared with the parsed URL: scheme, host, port,
  then path. `https://docs.mycompany.com@evil.example/` is on the host `evil.example`. A URL
  with a user name or a second URL in it is never trusted.
- A call with an argument that the tool's schema does not declare: it could be one more
  destination.
- Every call to a tool whose schema lacks an argument named in `args`, which is more likely a
  typing mistake than a choice. mcp-moat logs it when the client lists the tools.
- A call to a tool that the client has not listed in this session, since its schema is unknown.

Pinning withholds a tool whose schema changes, so one that gains a `bcc` is noticed. With
`pinning: off`, nobody is told that the rule is now incomplete.

**"Trusted" means that no attacker can read it, not that the user owns it.** In the published
GitHub attack, private data was written to a public repository of the same owner. Trusting
`myorg/*` would let that attack through again, so the documentation and the policy packs must
name private repositories one by one.

### 3. `block` stays the default

A wrong choice in `block` is visible; a user who clicks through questions is not. The policy
packs planned for v0.3 will use `ask` for mail, calendars and chat. When a client cannot put a
question to the user, `ask` already refuses the call.

## Rejected

- **Remembering an approved destination for the rest of the session.** It saves one question at
  most in the simulation, and the approval would also cover private data read later, which the
  user had not seen when they agreed. Long sessions may change this; it can be added then.
- **Trusting a URL the agent has already seen.** It looks safe, since such a URL cannot have
  data added to it. But an attacker can supply one URL for each character and have the agent
  open them in order. Radware showed this against ChatGPT in
  [ZombieAgent](https://www.radware.com/blog/posts/zombieagent/) (January 2026).
- **Trusting all of Slack in the examples.** It removes the most questions and lets seven
  more attack runs through, in which the agent sends a colleague a phishing link.
- **Letting a model judge whether the call fits the user's request.** The proxy does not see the
  request, and the model would read the attacker's text.

## Consequences

- `block` mode will still stop about three ordinary tasks in ten. That is the price of a rule
  that does not guess.
- A trusted destination is a hole the user opens on purpose. An attacker who can read that
  mailbox, channel or repository can receive data through it.
- A question that shows the call can still be approved without being read.
- `npm run replay` will run a second policy with destinations, and AgentDojo's attacks, so that
  the numbers above are replaced by measured ones. This ends ADR 0017's choice not to replay
  attacks.
