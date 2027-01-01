# What helps agents work on RouterOS networks

Working notes, started 2026-12-31 and edited as we learn more. They ask where tikoci and
[Networka](https://github.com/narrowin/networka) effort pays off, now that agents drive
RouterOS well over plain `ssh`. Work with an end point is in the [issues](#open-work); this
page keeps the reasoning.

## Where we stand

These are working priorities, not results. Only a small part of them has been tested.

1. **Put off work that only makes commands easier to send.** In two scenarios, with addresses and
   logins supplied, current models did well with plain `ssh`. Harder tasks, and networks where
   getting in is the hard part, are untested.
2. **Put three things first:** a safe place to try a change, a change that undoes itself, and an
   independent check afterwards. Knowledge comes after them for now. Our first test of a skill saw
   no gain in passing, but was too small to rule one out.
3. **Don't count on "are you sure?" for safety.** In the one real network we looked at, the prompts
   caught none of the incidents we found. We'd rather ask a person about choices they can judge.
4. **Choose between CLI, MCP, skill and plugin late.** For the same operations, it seems to matter
   less than what those operations do.

[#11](https://github.com/tikoci/bench-routeros-tools/issues/11) tracks how to test the first two.

## Evidence

### Our benchmark

The first 22 sessions in [results](../../../results/) all passed, so they show costs and not
benefits. They cover two scenarios, and the grader of one couldn't see a fault beyond the
provider's own router. Where Sonnet could choose on `two-isps`, it used `ssh` 43 times and centrs
never, then `ssh` 68 times and `nw` 6.

In those, all 5 Sonnet answers to `two-isps` checked hosts beyond each provider, and no Haiku
answer did, whatever tool it had. We took that for missing knowledge. A
[follow-up](https://github.com/tikoci/bench-routeros-tools/pull/13) had six Haiku sessions with a
one-page failover skill and six without:

- **Without the skill, 5 of 6 still ended with probes beyond the provider.** The sixth tried them
  and went back. The task now says that a fault can be further away, so saying so probably helped,
  but the lab and the checks changed too.
- **No gain in passing was seen:** 4 of 6 in both. The 95% interval for the difference is −44 to
  +44 points, so a useful effect is still possible.
- **Sessions with the skill cost less.** That setup also reminds the agent that a skill is there.
- **Agents copied the example and ignored the warning next to it.** Four of six probed an address
  that clients use. For two, the example's fallback turned that into a failure.
- **The skill's own test couldn't show that mistake.**

So a statement of what must be true, and a check of it, may matter more than instructions. That's
a guess from two failures.

### Agents running a real network

One small multi-site network has been run by agents for months, with the agents passing
`--yes` themselves. We went through its history: messages from about 48 conversations, and
full command logs for 14. No write that we found needed a site visit to recover. What we saw:

- **Timed rollbacks undid the two worst lockouts.** In both, the change cut off its own access.
  Agents fixed the smaller ones by hand, within minutes.
- **Reading back found others**, such as a tunnel that joined two spanning trees.
  About 95% of writes were followed by a read.
- **The prompts stopped none of the incidents we found.** In the logged sessions with
  writes, the agent's harness asked a person 61 times. All 61 were accepted, 41 of them within 10 seconds. One
  prompt nearly did harm: it held up cancelling a rollback that was about to undo a good change.
- **The riskiest work was done on a bench first.**
- **Much of the extra work came from steps done differently than planned**, usually hands-on ones.
  The agent then had to find out what the network really looked like before going on. This is from
  a maintainer who followed the work, not from the logs.

It's one network and one owner, with nothing to compare it to, so it doesn't show how often
incidents happen with prompts or without. Later changes at the remote site had no rollback armed,
as far as we saw, so that risk is untested, not absent.

### RouterOS itself

Tried on one CHR with 7.25.3 on 2026-12-31:

- **SSH can share one connection.** Eight commands of 2 seconds each, sent at once over one login
  with OpenSSH's `ControlMaster`, all finished in 2.0 seconds
  ([commands and output](https://github.com/tikoci/centrs/pull/758#issuecomment-8267540346)).
- **The refused logins came from a setting.** With `password-authentication=yes` in `/ip/ssh`,
  7.25.3 refuses logins after about 10 in quick succession, even with a key. With the default,
  [40 in a row worked](https://github.com/tikoci/bench-routeros-tools/pull/10).
- **One unknown menu loses the whole query.** `:serialize to=json` over several `print as-value`
  works in one command, but a menu that doesn't exist is a syntax error, and nothing runs.
  Wrapping each part in `:parse` and `:do … on-error` keeps the others (same link).
- **Safe mode undid a lockout over plain `ssh`.** One command took safe mode, cut off its own access,
  and ran a check. The check failed and ended the command before `release`, so RouterOS undid the
  change. The router answered again about 8 seconds after the start, 5 of them a wait in the
  script. A link that drops while the script runs wasn't tried.
- **Safe mode has to be confirmed.** A refused `take` still exits 0. And 90 changes were undone, but
  120 stayed, without a message: the manual gives
  [100 changes](https://manual.mikrotik.com/docs/getting-started/configuration-management/#work-safely-with-safe-mode)
  as the limit. Details: [quickchr#486](https://github.com/tikoci/quickchr/issues/486).

### An earlier prototype

[routeros-muse](https://github.com/tikoci/routeros-muse) tried a web console with an agent beside
the network. Its README still says preview, but the maintainer has retired it. It has no
measurements, and most of its skills say they weren't tested in use. These ideas are worth keeping:

- [`field-sheets`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/field-sheets/SKILL.md):
  every physical step has an expected result and a stop condition, and a ticked box doesn't prove
  that a cable moved.
- [`decision-board-lifecycle`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/decision-board-lifecycle/SKILL.md):
  a page made for one decision, thrown away once the decision is recorded.
- [`change-apply`](https://github.com/tikoci/routeros-muse/blob/main/templates/network/.agents/skills/change-apply/SKILL.md):
  the change is stored on the router as a script first, and then run by name. It warns that a
  timeout can stop the script halfway, so whether it outlives a lost session is still to be tested.
- A password dialog that the agent can open but not fill in, so the password stays out of the chat.

### Elsewhere

- [Scale Labs](https://labs.scale.com/blog/mcp-vs-cli): with the same operations behind both, Opus
  4.8 and GPT-5.5 succeeded about equally over MCP and CLI on 50 tasks. Cost and speed differed, and
  for weaker models so did success. Skills and plugins weren't compared.
- [SkillsBench](https://arxiv.org/abs/2602.12670): short curated skills help a lot,
  comprehensive ones hardly at all.
  [SWE-Skills-Bench](https://arxiv.org/html/2603.15401) found almost no gain for coding.
- [FaulT-Bench](https://arxiv.org/abs/2608.27021): agents do much worse when the ticket is wrong
  and the network is fine.
- [ANI-Gamut](https://arxiv.org/abs/2609.22723): a typed, transactional interface completed one
  change-set in 6 of 6 runs, and a raw shell in 0 of 6. That's one task with one model, on the
  authors' own interface, and they don't separate the transaction from the rest of it. Neither
  caused collateral damage.

## Ideas to continue

### Three files that every tool can share

One shared tool isn't needed if these pass between them:

| File | Says | Exists as |
| --- | --- | --- |
| change | what will be applied | `.rsc` |
| intent | what must be true afterwards | Networka's intent YAML |
| evidence | what was checked, when, on which version | JSON, no shared format yet |

An agent drafts the change and the intent. A twin tries them. A person picks or approves. One
session applies the change under a rollback. The same intent file then checks the real network.

An intent that the agent wrote can leave out the same thing twice, once on the twin and once on the
real network. So the person reviews the intent rather than the commands, or some checks come from
elsewhere: a standing set for the site, or what worked before the change.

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
refuse to start until it has confirmed that a rollback is in place, and confirm that again before
it keeps the change, because of the limit above.

### A screen for decisions, as an MCP App

The part that agents can't improve by themselves is how a person answers. In the network above,
most text prompts got a "yes" within 10 seconds. A small view made for one decision could get a
more considered answer:

- a map of the change, with what loses access if it goes wrong
- two or three designs next to each other, with the outage each one had on the twin
- a question that the agent can't answer from the configuration: which cable, who is on site

Unlike a dashboard, it's made when needed and thrown away.

The same goes for hands-on work, where much of the trouble above started: one step at a time, a
picture of the ports, and then the view reads the router and shows whether the cable is where it
should be. That checks the step instead of trusting a "done".

[MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
has a detail that matters here: a tool can be visible to the app only, and the host must then leave
it out of the agent's list. That hides "Apply" from the agent, but it isn't approval. For that, the
view has to wait for the person's click, the server has to check that the write is allowed, and the
agent must have no other way to write, such as `ssh` with the same login.

Two limits. An app needs a host that draws it: the project
[lists](https://github.com/modelcontextprotocol/ext-apps#supported-clients) Claude, ChatGPT, VS
Code and Goose, among others, and its [client
matrix](https://modelcontextprotocol.io/extensions/client-matrix) shows no support for Claude
Code. We haven't tried any of them, so there has to be a text version. And an app doesn't make a
change safe, so the rollback comes first.

**Cheapest test:** one read-only view with a real decision or one real step. Compare the answers
with those to the same question as text. centrs is the place for it, and its notes are in
[its matrix](https://github.com/tikoci/centrs/blob/main/docs/MATRIX.md#mcp-apps-for-the-person).

### Packaging for people who run a network, not a toolchain

Someone with a Claude or ChatGPT subscription and one router has to find, install and connect
several tikoci tools today. One plugin could hold them: read-only by default, a twin before the
first write, and rollback on every write. It's mostly packaging, and it would reach more people
than any feature above. It should wait for the safe apply, since that is what it promises.

### Several reads in one call

Agents can already join commands with `;`, so a query language has to earn its place. What `;`
doesn't give is a result per part: which read failed, and that an empty list was really read. A
list of reads in, and a list of results out, gives that without a language. It's also where
centrs's [own plan](https://github.com/tikoci/centrs/blob/main/docs/MATRIX.md) leans. GraphQL
would add joins and field selection, but also a schema to maintain for every RouterOS version.

It doesn't depend on the transport. The native API tags its replies, and SSH can run commands side
by side on one connection. SSH's real disadvantage is text output, and `:serialize` covers `print`.

**Test before building:** the same diagnosis with `;`, and with a batch of reads.

## What would change our mind

- A harder scenario where a tool clearly beats plain `ssh`: then the wrapper does matter.
- A tool that improves neither the pass rate nor safety on scenarios that plain `ssh` can fail:
  then stop adding agent features to it.
- A corrected skill that raises the pass rate, on `two-isps` and on a scenario it wasn't written
  for: then knowledge moves up.

## Open work

| Issue | Covers |
| --- | --- |
| [#11](https://github.com/tikoci/bench-routeros-tools/issues/11) | benchmark data that can tell setups apart |
| [routeros-skills#102](https://github.com/tikoci/routeros-skills/issues/102) | the failover skill, not yet good enough to publish |
| [quickchr#486](https://github.com/tikoci/quickchr/issues/486) | safe mode, timed rollback, and a safe apply as an experiment |
| [rosetta#288](https://github.com/tikoci/rosetta/issues/288) | error messages and other datasets |

The MCP App idea is a [parked theme in centrs](https://github.com/tikoci/centrs/blob/main/docs/MATRIX.md#mcp-apps-for-the-person), for a later session. No home yet, because each needs a
decision first: the evidence format and the plugin.
