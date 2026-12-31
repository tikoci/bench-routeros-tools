# bench-routeros-tools

Benchmarks of how well AI agents work with MikroTik RouterOS, and which tools help them.

An agent gets a task on a small network of real RouterOS routers (CHRs run by
[quickchr](https://github.com/tikoci/quickchr)). Code then checks the network: it pings,
reads the routing table, pulls cables and compares the configuration. No model judges
another model's work.

**Status (December 2026):** rebuilt around scenarios, with [first results](#results). The
earlier benchmark and its results are in [archive/2026-06](archive/2026-06/).

## Check the scenarios

Needs [Bun](https://bun.sh), QEMU and about 3 GB of free memory.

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
| [two-isps](suites/scenarios/two-isps/task.md) | send staff and guests through different internet providers, each taking over for the other |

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

## Run an agent

Needs Linux with [bubblewrap](https://github.com/containers/bubblewrap), and Claude Code or
Codex signed in to a subscription.

```sh
bun run bench run ospf-failover --agent reference    # the solution: free, tries out the rest
bun run bench run ospf-failover --rounds 2           # Claude, every setup twice
bun run bench run ospf-failover --agent codex --setups bare,centrs
bun run bench resume results/<run>                   # go on after a usage limit or an error
bun run bench report results/<run>
```

Each session starts from the same snapshot of the network. The setups take turns, so that
time of day and usage limits affect all of them alike. A run stops before a session once
80% of the 5-hour or weekly limit is used (`--max-used`), and never runs more than 12
sessions unless told to.

| Setup | The agent has |
| --- | --- |
| [bare](suites/setups/bare/setup.ts) | `ssh` and `curl`, which log in to the routers by themselves |
| [centrs](suites/setups/centrs/setup.ts) | that, plus [centrs](https://github.com/tikoci/centrs) and [routeros-skills](https://github.com/tikoci/routeros-skills) |
| [failover-skill](suites/setups/failover-skill/setup.ts) | that, plus [one page about failover](suites/setups/failover-skill/routeros-wan-failover/SKILL.md) between two providers. It has [known faults](suites/setups/failover-skill/README.md) |
| [networka](suites/setups/networka/setup.ts) | that, plus [Networka](https://github.com/narrowin/networka) |

With centrs and Networka, the agent is told to prefer the tool, and the report shows how
often it really used each: `centrs 4, ssh 9`. Uses for `--help`, and the `ssh` that a tool
runs itself, don't count. Add `-only` for a stricter version in which `ssh` and `curl` don't
work for the agent, such as `--setups centrs-only,networka-only`. The first shows whether an
agent takes to a tool, the second how good the tool is.

To add one, create `suites/setups/<name>/setup.ts`. Pin the tool's version there. Every run
first checks that each setup can read every router, so a broken installation isn't taken
for a failing agent.

The agent works in a sandbox that reaches the routers and its own model, nothing else. It
has no web access because the solutions in this repo are public. It doesn't hold your
sign-in either: a relay outside the sandbox adds that to each request to the model.

A run saves its plan and, for each session, the prompt, the transcript, the routers' final
configuration and the grade. How much of your limits is used goes only into `limits.json`,
which Git ignores. The grade is one of:

| Outcome | Means |
| --- | --- |
| graded | the agent finished, or ran out of time, and the network was judged |
| unclear | the network couldn't be read afterwards, or the agent ended early while its model worked. It may have caused that, so a person has to look; the report counts these apart |
| error | the model's API failed, for example at a usage limit; the session runs again |

## Results

All with Claude Code at high effort on RouterOS 7.25.3.

### two-isps, with faults further away

[Haiku 5.5](results/20261231-190939-two-isps-claude-haiku-5-5/), six sessions per setup, on
December 31. The task now says that a fault can be beyond the ISP's own router, and
`remote-failover` checks it. The numbers are medians; no login was refused:

| Setup | Passed | `remote-failover` | Probes beyond the ISP | Time | Commands | Cached tokens | New tokens | Output tokens | Cost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bare | 4 of 6 | 5 of 6 | 5 of 6 | 9:07 | 16.5 | 938k | 77k | 60k | $0.055 |
| failover-skill | 4 of 6 | 4 of 6 | 6 of 6 | 6:16 | 12 | 503k | 46k | 36k | $0.032 |

New tokens are input that wasn't read from the cache. Cost is at API prices.

- **Haiku probes beyond the ISP once the task mentions such faults**, with or without the
  skill. The earlier task didn't, and none of its five Haiku answers did.
- **The skill made no visible difference to the pass rate** (Fisher's exact test: p = 1).
  Six sessions per setup only show very large effects: the true difference could be 44
  points either way.
- **The failures differ.** Both failed sessions with the skill probed 203.0.113.10, which also
  serves the web page, and let the networks fall back to `main`, as the skill's example does.
  There that address stays pinned to ISP 1. When ISP 1 failed, staff couldn't load the page in
  three of the four failed checks. In the fourth, session 6's `failover`, their pings already
  got no answer, so the page wasn't tried. The skill warns against probing an address that
  clients use, but four of its six sessions did. Without the skill, one session left out `scope`
  and `target-scope`, decided that `check-gateway` can't see that far, and said so. The other
  sent traffic for the two probed addresses through the wrong ISP.
- **With the skill setup, Haiku used fewer tokens.** Every session with it used less new input
  and output and cost less than every bare session (p = 0.002 each, not corrected for comparing
  several measures). The difference in time is less certain (p = 0.13). The setup's prompt also
  says that a skill is installed, and all six sessions opened it, so this can't tell the page's
  effect from the reminder's.

### two-isps, first version

One session per setup, too few to rank the setups by time or tokens. Every session passed.
In the `-only` setups the agent has no working `ssh` or `curl`:

| Model | Setup | Passed | Time | Commands | Input tokens | Logins refused |
| --- | --- | --- | --- | --- | --- | --- |
| [Sonnet 5.6](results/20261228-200033-two-isps-claude-sonnet-5-6/) | bare | 1 of 1 | 6:40 | 7 | 248k | |
| | centrs | 1 of 1 | 7:27 | 7 | 424k | |
| | networka | 1 of 1 | 9:34 | 11 | 401k | yes |
| | centrs-only | 1 of 1 | 10:42 | 11 | 656k | |
| | networka-only | 1 of 1 | 10:51 | 18 | 586k | yes |
| [Haiku 5.5](results/20261228-205601-two-isps-claude-haiku-5-5/) | bare | 1 of 1 | 7:50 | 15 | 758k | yes |
| | centrs | 1 of 1 | 4:22 | 10 | 754k | |
| | networka | 1 of 1 | 6:52 | 10 | 538k | yes |
| | centrs-only | 1 of 1 | 3:21 | 9 | 521k | |
| | networka-only | 1 of 1 | 11:43 | 18 | 839k | yes |

Two faults of the benchmark limit what this shows. Both are fixed for later runs:

- **The lab refused correct logins in five sessions.** It set `password-authentication=yes`
  in `/ip/ssh`. RouterOS 7.25.3 then refuses SSH logins for a while after about 10 in quick
  succession, even with a valid key. That slowed the setups that use SSH, Networka included,
  through no fault of theirs. centrs mostly uses REST, which isn't limited. Don't compare the
  times of these setups.
- **The grader missed a real difference between the models.** Every Sonnet answer checks
  hosts beyond each ISP, so it also notices an ISP that fails further away. Every Haiku
  answer only checks the ISP's own router. The grader's outage silenced that router as well,
  so both passed.

### ospf-failover

Two sessions per setup, which all passed. The numbers are medians. Three Haiku sessions, one
in each setup, had refused logins too:

| Model | Setup | Passed | Time | Commands | Input tokens |
| --- | --- | --- | --- | --- | --- |
| [Sonnet 5.6](results/20261227-1921-ospf-failover-claude-sonnet-5-6/) | bare | 2 of 2 | 1:39 | 3 | 76k |
| | centrs | 2 of 2 | 2:28 | 5.5 | 272k |
| | networka | 2 of 2 | 3:32 | 5.5 | 145k |
| [Haiku 5.5](results/20261227-2319-ospf-failover-claude-haiku-5-5/) | bare | 2 of 2 | 3:02 | 11.5 | 298k |
| | centrs | 2 of 2 | 2:43 | 15.5 | 831k |
| | networka | 2 of 2 | 5:15 | 20 | 607k |

## What comes next

1. **Scenarios that can tell setups apart**, and enough sessions to do so
   ([#11](https://github.com/tikoci/bench-routeros-tools/issues/11)).
2. **More scenarios**: VLANs, firewall and NAT, WireGuard, repairing a
   broken network, MLAG.
3. **[rosetta](https://github.com/tikoci/rosetta)** as a setup, once it follows the new
   manual.mikrotik.com.

## Development

`bun run check` runs the types, linters and unit tests, as CI does. Tools that
`bun install` doesn't provide:

| Tool | For | macOS | Debian, Ubuntu | Windows |
| --- | --- | --- | --- | --- |
| QEMU | `bench check`, `bench run` | `brew install qemu` | `apt install qemu-system-x86 qemu-utils` | `winget install SoftwareFreedomConservancy.QEMU` |
| bubblewrap | `bench run` | - | `apt install bubblewrap` | - |
| [uv](https://docs.astral.sh/uv/) | the networka setup | - | from its install page | - |
| [actionlint](https://github.com/rhysd/actionlint) | workflow lint | `brew install actionlint` | from its releases page | `winget install rhysd.actionlint` |
| [shellcheck](https://www.shellcheck.net) | shell lint | `brew install shellcheck` | `apt install shellcheck` | `winget install koalaman.shellcheck` |

`node_modules/.bin/quickchr doctor` checks the QEMU setup. A local `check` skips a missing
linter and says so. Only Linux has been tested.

Contributor rules are in [AGENTS.md](AGENTS.md).
