# Agent instructions

tikoci rules are in the house skills: read
<https://tikoci.dev/house/skills/tikoci-house/SKILL.md> first. Which repo owns what:
<https://tikoci.dev/house/skills/tikoci-crossref/SKILL.md>.

Benchmarks of agents working on RouterOS. [README.md](README.md) explains how it works and
how to add a scenario.

## Layout

- `bench/`: the command-line tool. `lab.ts` runs the routers, `check.ts` proves graders,
  `scenario.ts` defines what a scenario folder holds.
- `suites/scenarios/<name>/`: one folder per scenario.
- `scripts/`: repo tooling (`audit.ts`, `lint-external.sh`).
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
- Work and small items are issues; there is no backlog file.

## Commands

- `bun run check`: types, lint and unit tests. No network or VM.
- `bun run audit`: known vulnerabilities in the packages. CI runs it when they change, and
  weekly.
- `bun run test:scenarios`: every scenario on real CHRs. It removes its own machines, named
  `bench-<random id>-…`; leave any others alone.

## House skills

All referenced, none copied: read `https://tikoci.dev/house/skills/<name>/SKILL.md` when
the task matches.

- tikoci-toolchain, tikoci-linting: code and config
- tikoci-testing, tikoci-grounding: tests, and claims about RouterOS
- tikoci-pr-flow: every change
- tikoci-ci, tikoci-dependencies, tikoci-github: workflows, packages, repository settings
- tikoci-docs: where a document goes

## House exceptions

- `bench check` is the integration tier. It is a command rather than a `bun:test` suite
  because its report is the evidence a PR needs.
- The scenario check doesn't run in CI yet, so its output goes in the PR.
