# bench-routeros-tools

Benchmarks of how well AI agents work with MikroTik RouterOS, and which tools help them.

An agent gets a task on a small network of real RouterOS routers (CHRs run by
[quickchr](https://github.com/tikoci/quickchr)). Code then checks the network: it pings,
reads the routing table, pulls cables and compares the configuration. No model judges
another model's work.

**Status (December 2026):** rebuilt around scenarios. The checker and the first scenario
work. The part that runs agents isn't written yet, so there are no new results. The
earlier benchmark and its results are in [archive/2026-06](archive/2026-06/).

## Check the scenarios

Needs [Bun](https://bun.sh), QEMU and about 2 GB of free memory.

```sh
bun install
bun run bench check                                  # every scenario
bun run bench check ospf-failover --routeros long-term
```

`check` calls no model. It proves that a scenario's grader can be trusted, by grading
labs whose answer is known:

- the reference solution must pass every check, and so must other right answers
- the untouched lab must fail
- each deliberately broken variant must fail exactly the checks listed for it

| Scenario | The agent has to |
| --- | --- |
| [ospf-failover](suites/scenarios/ospf-failover/task.md) | set up OSPF on three routers so that traffic survives a cable failure |

## Add a scenario

Create a folder in `suites/scenarios/`:

| Path | Holds |
| --- | --- |
| `task.md` | what the agent is told |
| `lab/<router>.rsc` | the configuration each router starts with |
| `solution/<router>.rsc` | a reference answer |
| `alternatives/<name>/<router>.rsc` | optional: another right answer, applied instead of the solution |
| `broken/<mistake>/<router>.rsc` | one mistake, applied on top of the solution |
| `scenario.ts` | the cabling, the checks, and which checks each broken variant fails |

`.rsc` files hold one command per line. Copy
[ospf-failover](suites/scenarios/ospf-failover/) to start, then run
`bun run bench check <name>` until it passes.

Everything the checks enforce has to be in `task.md`, time limits included. Write a broken
variant for each mistake that looks fine at first: the OSPF one that matters most answers
every ping until the cable is pulled. Add an alternative for each right answer that looks
unlike the solution, so the grader doesn't reward one style.

Unrelated changes are looked for in each router's export, plus its users and certificates,
which an export leaves out. Files and passwords aren't compared, so `task.md` says so.

## What comes next

1. **A runner** for Claude Code and Codex, both on subscriptions. It interleaves the tool
   setups, records each session as it ends, pauses at a set share of the 5-hour and weekly
   limits, and resumes later. Agents run in a sandbox that can't read the solutions here.
2. **Tool setups** to compare: plain SSH and REST, [centrs](https://github.com/tikoci/centrs)
   with [routeros-skills](https://github.com/tikoci/routeros-skills), and
   [Networka](https://github.com/narrowin/networka).
   [rosetta](https://github.com/tikoci/rosetta) joins once it follows the new
   manual.mikrotik.com.
3. **More scenarios**: VLANs, firewall and NAT, WireGuard, repairing a broken network, MLAG.

## Development

`bun run check` runs the types, linters and unit tests, as CI does. Tools that
`bun install` doesn't provide:

| Tool | For | macOS | Debian, Ubuntu | Windows |
| --- | --- | --- | --- | --- |
| QEMU | `bench check` | `brew install qemu` | `apt install qemu-system-x86 qemu-utils` | `winget install SoftwareFreedomConservancy.QEMU` |
| [actionlint](https://github.com/rhysd/actionlint) | workflow lint | `brew install actionlint` | from its releases page | `winget install rhysd.actionlint` |
| [shellcheck](https://www.shellcheck.net) | shell lint | `brew install shellcheck` | `apt install shellcheck` | `winget install koalaman.shellcheck` |

`node_modules/.bin/quickchr doctor` checks the QEMU setup. A local `check` skips a missing
linter and says so. Only Linux has been tested.

Contributor rules are in [AGENTS.md](AGENTS.md).
