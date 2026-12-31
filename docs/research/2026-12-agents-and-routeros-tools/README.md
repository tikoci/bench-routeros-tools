# What helps agents work on RouterOS networks

Working notes, started 2026-12-31 and edited as we learn more. They ask where tikoci and
[Networka](https://github.com/narrowin/networka) effort pays off, now that agents drive
RouterOS well over plain `ssh`. Work with an end point is in the [issues](#open-work); this
page keeps the reasoning.

## Where we stand

1. **Making commands easier to send isn't worth more effort.** Current models already do it.
2. **Three things look worth it:** a safe place to try a change, a change that undoes itself, and
   a check afterwards that wasn't written by the agent. Knowledge was a fourth, but our first
   test of it showed no gain in passing.
3. **Asking "are you sure?" isn't a safety measure.** Rollback and checks are. A person's
   attention is worth spending on a choice they can judge.
4. **CLI, MCP, skill or plugin is packaging.** It decides who can use a tool, not how good it is.

Points 1 and 3 have evidence below. Point 2 is mostly a judgment, and issue [#11](https://github.com/tikoci/bench-routeros-tools/issues/11) is how we test it.

## Evidence

### Our benchmark

The first 22 sessions in [results](../../../results/) all passed, so they show costs and not
benefits. Told to prefer a tool, Sonnet still used `ssh` for most of the work.

In those, all 5 Sonnet answers to `two-isps` checked hosts beyond each provider, and no Haiku
answer did, whatever tool it had. We took that for missing knowledge. A
[follow-up](https://github.com/tikoci/bench-routeros-tools/pull/13), six Haiku sessions with a
one-page failover skill and six without, says otherwise:

- **Haiku knew the method, but not that it was needed.** Once the task mentioned faults further
  away, 5 of 6 sessions without the skill checked beyond the provider.
- **The skill didn't change the pass rate**, 4 of 6 each. Six per setup only shows very large
  effects. Sessions with the skill did cost less.
- **Agents copied the example and ignored the warning next to it.** Four of six did what the skill
  said not to do. For two, the example's fallback turned that into a failure.
- **The skill's own test couldn't show that mistake.**

So a statement of what must be true, and a check of it, may matter more than instructions. That's
a guess from two failures.

### Agents running a real network

One small multi-site network has been run by agents for months, with the agents passing
`--yes` themselves. We went through its history: messages from about 48 conversations, and
full command logs for 14. No write that we found needed a site visit to recover. The reasons:

- **Timed rollbacks undid the two worst lockouts.** In both, the change cut off its own access.
  Agents fixed the smaller ones by hand, within minutes.
- **Reading back found the rest**, such as a tunnel that joined two spanning trees.
  About 95% of writes were followed by a read.
- **Approval stopped none of the incidents.** In the logged sessions with writes, the agent's
  harness asked a person 61 times. All 61 were accepted, 41 of them within 10 seconds. One
  prompt nearly did harm: it held up cancelling a rollback that was about to undo a good change.
- **The riskiest work was done on a bench first.**
- **Much of the extra work came from steps done differently than planned**, usually hands-on ones.
  The agent then had to find out what the network really looked like before going on. This is from
  a maintainer who followed the work, not from the logs.

It's one network and one owner. Later changes at the remote site had no rollback armed, as far
as we saw, so that risk is untested, not absent.

### RouterOS itself

Tried on one CHR with 7.25.3 on 2026-12-31:

- **SSH shares one connection.** Eight commands of 2 seconds each, sent at once over one login
  with OpenSSH's `ControlMaster`, all finished in 2.0 seconds. The limit people hit is on new
  logins, not on commands.
- **One unknown menu loses the whole query.** `:serialize to=json` over several `print as-value`
  works in one command, but a menu that doesn't exist is a syntax error, and nothing runs.
  Wrapping each part in `:parse` and `:do … on-error` keeps the others.
- **Safe mode works over plain `ssh`.** `take`, change, check, `release` in one command brought a
  router back about 8 seconds after it started, though it had cut off its own access. After 120 changes it had
  silently stopped protecting anything. Details: [quickchr#486](https://github.com/tikoci/quickchr/issues/486).

### An earlier prototype

[routeros-muse](https://github.com/tikoci/routeros-muse), a prototype that is now retired, tried a web console with an agent beside the network. It has no measurements, and most of
its skills say they weren't tested in use, but these ideas are worth keeping:

- [`field-sheets`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/field-sheets/SKILL.md):
  every physical step has an expected result and a stop condition, and a ticked box doesn't prove
  that a cable moved.
- [`decision-board-lifecycle`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/decision-board-lifecycle/SKILL.md):
  a page made for one decision, thrown away once the decision is recorded.
- [`change-apply`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/change-apply/SKILL.md):
  the change is stored on the router as a script and run there, so it doesn't depend on the session.
- A password dialog that the agent can open but not fill in, so the password stays out of the chat.

### Elsewhere

- [Scale Labs](https://labs.scale.com/blog/mcp-vs-cli): on the newest models, MCP and CLI succeed
  about equally. Cost and speed differ.
- [SkillsBench](https://arxiv.org/abs/2602.12670): short curated skills help a lot,
  comprehensive ones hardly at all.
  [SWE-Skills-Bench](https://arxiv.org/html/2603.15401) found almost no gain for coding.
- [FaulT-Bench](https://arxiv.org/abs/2608.27021): agents do much worse when the ticket is wrong
  and the network is fine.
- [ANI-Gamut](https://arxiv.org/abs/2609.22723): a transactional interface passed 6 of 6 changes
  and a raw shell 0 of 6. That was one task, on the authors' own interface.

## Ideas to continue

### Three files that every tool can share

One shared tool isn't needed if these pass between them:

| File | Says | Exists as |
| --- | --- | --- |
| change | what will be applied | `.rsc` |
| intent | what must be true afterwards | Networka's intent YAML |
| evidence | what was checked, when, on which version | JSON, no shared format yet |

An agent writes the change and the intent. A twin proves them. A person picks or approves. One
session applies the change under a rollback. The same intent file then checks the real network.

### The twin is a recipe, not a new orchestrator

quickchr gets you a RouterOS device quickly, and should stay that. centrs talks to devices,
real or virtual. What's missing is the part between: turn a site's exports into a lab, say what
couldn't be copied (radios, switch chips, the provider's side), rehearse, compare. That can
start as a skill and an example script. It becomes a tool only if agents keep getting the same step
wrong. containerlab, which Networka already uses, covers larger topologies.

### One command that applies safely

Probably the most useful thing to build next, in centrs, Networka or as a plain script: apply a
file under safe mode or a timed rollback, run a check, keep it only if the check passes, and say
which of those happened. It needs no confirmation prompt for the ordinary case. It should
refuse to start when it can't get a rollback, and count changes, because of the limit above.

### A screen for decisions, as an MCP App

The part that agents can't improve by themselves is how a person answers. A text prompt gets
"yes" in a few seconds. A small view made for one decision could get a considered answer:

- a map of the change, with what loses access if it goes wrong
- two or three designs next to each other, with the outage each one had on the twin
- a question that the agent can't answer from the configuration: which cable, who is on site

Unlike a dashboard, it's made when needed and thrown away.

The same goes for hands-on work, where much of the trouble above started: one step at a time, a picture of the ports, and then the view reads the router and shows whether the cable is
where it should be. That checks the step instead of trusting a "done".

[MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
has a detail that matters here: a tool can be visible to the app only, and the host must then leave
it out of the agent's list. "Apply" could be a button that the agent can't press. This only holds
if the agent has no other write access, such as `ssh` with the same login.

Two limits. An app needs a host that draws it: the project lists Claude, ChatGPT and VS Code, but we
haven't confirmed that a terminal agent does, so there has to be a text version. And an app doesn't
make a change safe, so the rollback comes first.

**Cheapest test:** one read-only view with a real decision or one real step. Compare the answers
with those to the same question as text. centrs is the place for it, and its notes are in
[centrs#758](https://github.com/tikoci/centrs/pull/758).

### Packaging for people who run a network, not a toolchain

Someone with a Claude or ChatGPT subscription and one router has to find, install and connect
several tikoci tools today. One plugin could hold them: read-only by default, a twin before the
first write, and rollback on every write. It's mostly packaging, and it would reach more people than any
feature above. It should wait for the safe apply, since that is what it promises.

### Several reads in one call

Agents can already join commands with `;`, so a query language has to earn its place. What `;`
doesn't give is a result per part: which read failed, and that an empty list was really read.
A list of reads in, and a list of results out, gives that without a language. It's also where centrs's
[own plan](https://github.com/tikoci/centrs/blob/main/docs/MATRIX.md) leans. GraphQL would add
joins and field selection, but also a schema to maintain for every RouterOS version.

It doesn't depend on the transport. The native API tags its replies, and SSH can run commands side
by side on one connection. SSH's real disadvantage is text output, and `:serialize` covers `print`.

**Test before building:** the same diagnosis with `;`, and with a batch of reads.

## What would change our mind

- A harder scenario where a tool clearly beats plain `ssh`: then the wrapper does matter.
- A tool that improves neither the pass rate nor safety on scenarios that plain `ssh` can fail:
  then stop adding agent features to it.
- A corrected skill that raises the pass rate, on `two-isps` and on a scenario it wasn't written
  for: then knowledge goes back on the list.

## Open work

| Issue | Covers |
| --- | --- |
| [#11](https://github.com/tikoci/bench-routeros-tools/issues/11) | benchmark data that can tell setups apart |
| [routeros-skills#102](https://github.com/tikoci/routeros-skills/issues/102) | the failover skill, not yet good enough to publish |
| [quickchr#486](https://github.com/tikoci/quickchr/issues/486) | safe mode, timed rollback, and a safe apply as an experiment |
| [rosetta#288](https://github.com/tikoci/rosetta/issues/288) | error messages and other datasets |

The MCP App idea is parked in centrs's matrix, for a later session. No home yet, because each needs a
decision first: the evidence format and the plugin.
