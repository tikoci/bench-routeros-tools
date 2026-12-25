# Agent instructions

Benchmarks of agents working on RouterOS. [README.md](README.md) explains how it works and
how to add a scenario.

## Layout

- `bench/`: the command-line tool. `lab.ts` runs the routers, `check.ts` proves graders,
  `scenario.ts` defines what a scenario folder holds.
- `suites/scenarios/<name>/`: one folder per scenario.
- `archive/`: finished work, frozen. Don't edit, port or lint it.

## Rules

- **No model is graded by an unproven grader.** A new or changed scenario passes
  `bun run bench check <name>` first. Put its output in the PR.
- **A lab or grader that breaks is an error, never a failed check.** Throw; don't return
  `pass: false` for something that couldn't be read.
- **Results are only ever added.** Never overwrite an earlier run's file. The June 2026
  results lost three models that way.
- **Grade with plain REST, pings and captures**, not with a tool being compared (centrs,
  Networka).
- **Model runs cost the maintainer's subscription limits.** Ask before starting more than
  12 sessions.
- CHRs only. Never put real credentials, addresses, captures or customer names in a
  scenario or a result.

## Commands

- `bun run check`: types, lint and unit tests. No network or VM.
- `bun run test:scenarios`: every scenario on real CHRs. It removes its own machines, named
  `bench-<random id>-…`; leave any others alone.

## House skills

Referenced, not copied. Read the one that fits before you start:

- [tikoci-toolchain](https://tikoci.dev/house/skills/tikoci-toolchain/SKILL.md) and
  [tikoci-linting](https://tikoci.dev/house/skills/tikoci-linting/SKILL.md): code and config
- [tikoci-testing](https://tikoci.dev/house/skills/tikoci-testing/SKILL.md): tests
- [tikoci-pr-flow](https://tikoci.dev/house/skills/tikoci-pr-flow/SKILL.md): pull requests

## House exceptions

- `bench check` is the integration tier. It is a command rather than a `bun:test` suite
  because its report is the evidence a PR needs.
- The scenario check doesn't run in CI yet, so its output goes in the PR.
