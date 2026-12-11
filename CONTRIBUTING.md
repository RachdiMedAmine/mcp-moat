# Contributing

Thanks for looking. Issues and pull requests are welcome; for anything larger than a bug fix,
open an issue first so we can agree on the approach.

## Setup

Node 22 or later.

```sh
npm install
npm run lint       # eslint and prettier
npm run typecheck
npm test
```

## Conventions

- Keep commits small and about one thing. Write the message as what the change does, with a
  body that says why when it is not obvious.
- Comments explain why, not what.
- Tests run against real MCP servers over real stdio where it matters, not mocks of the SDK.
- A change in behaviour that someone could reasonably have decided differently gets a short
  record in `docs/decisions/` (copy the format of an existing one).
- New attack techniques belong in the benchmark first, as a scenario that fails, then in the
  proxy.

## Reporting security issues

See [SECURITY.md](SECURITY.md). Please do not open public issues for bypasses.
