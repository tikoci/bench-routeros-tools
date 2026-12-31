# failover-skill

`bare`, plus [one page about failover](routeros-wan-failover/SKILL.md) and a line in the prompt
that says it's installed.

**Don't use that page as a guide.** It's kept exactly as the December 2026 sessions had it, so
that their results still belong to it. These faults were found since:

- **Its test can pass when failover doesn't work.** Blocking the probe on your own router only
  shows that the routes switch. The probed address still answers clients then, but it doesn't when
  the provider really fails. Tried on 7.25.3 with the routes of session 3: with the probe blocked,
  the page still loaded. With the traffic stopped at the provider, it didn't. To test recovery,
  stop traffic beyond the provider's router and open new connections from each network.
- **Its example falls back to `main`,** where each probed address is pinned to one provider.
  Clients that use such an address lose it when that provider fails.
- **It doesn't mention FastTrack.** FastTrack
  [works only with the main routing table](https://manual.mikrotik.com/docs/firewall-and-quality-of-service/connection-tracking/#fasttrack),
  and RouterOS's default firewall turns it on. Connections that use another table have to be
  excluded from it. The `two-isps` lab can't show this.
- **`scope=10` with `target-scope=11` isn't the only way.** The host route's `scope` has to be no
  higher than the default route's `target-scope`. Four sessions without the page passed with the
  default scope and `target-scope=30`.

A corrected version gets a setup of its own.
[routeros-skills#102](https://github.com/tikoci/routeros-skills/issues/102) tracks the skill to publish.
