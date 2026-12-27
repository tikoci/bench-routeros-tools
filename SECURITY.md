# Security Policy

<!-- From tikoci-github's SECURITY.example.md. Settings read back on 2026-12-27 with the
commands in tikoci-github's references/settings.md; the zizmor and bun audit rows are checked
against .github/workflows. Compare again whenever a setting changes. -->

## Reporting a vulnerability

Report privately through
[private vulnerability reporting](https://github.com/tikoci/bench-routeros-tools/security/advisories/new).
Do **not** open a public issue for an undisclosed vulnerability. A maintainer
answers in the advisory.

## Scope

This project boots disposable RouterOS CHRs under QEMU with quickchr, runs the commands in
a scenario's files on them, and grades the result. It connects to no other router and
stores no credentials: quickchr gives each CHR a generated login. Scenarios and results
are synthetic. Vulnerabilities in RouterOS itself go to MikroTik.

`bench run` also gives an AI agent a shell, in a [sandbox](bench/sandbox.ts) that reaches
those CHRs and the agent's own model, nothing else: no web, no local services, none of
your files. The CHRs have no way out either. Your Claude or Codex sign-in stays outside: a
[relay](bench/relay.ts) adds it to requests for the model and turns down all others. The
agent can use up your allowance, but can't read the sign-in. A way out of the sandbox, or
to the sign-in, is a vulnerability.

## Code scanning

| Check | State |
| --- | --- |
| CodeQL, default setup, Extended suite | enabled for `javascript-typescript` and `actions`. The Python in `archive/` is frozen, doesn't run, and isn't scanned |
| zizmor workflow audit, reported to code scanning | enabled |
| Secret scanning with push protection | enabled |
| Private vulnerability reporting | enabled |
| Dependabot alerts and security updates | enabled for GitHub Actions; Bun packages are not supported, so `bun audit` runs on dependency changes and weekly |
| Dependabot version updates | GitHub Actions and Bun, weekly |
| Actions policy | read-only workflow token; actions must be pinned to a full commit SHA |
| Dependency review | not enabled: the dependency graph does not read `bun.lock` |
| Code Quality, AI findings | not enabled: paid features |

GitHub pauses the weekly runs after 60 days without activity in the repository. Re-enable
them in the Actions tab when work resumes.

Open alerts are fixed, or dismissed in the Security tab with a written reason. An alert in
`test/` that flags what the code is for is dismissed as "used in tests" only when a guard
keeps the code to that purpose, with a comment naming the guard.

## Supported versions

Only `main`. There are no releases.
