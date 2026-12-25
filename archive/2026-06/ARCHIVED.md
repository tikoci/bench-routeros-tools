# Archived: the May–June 2026 benchmark

Frozen in December 2026. This compared six ways of supporting an agent (rosetta, skills,
an MCP server and their combinations), mostly by structural measures such as token cost,
with small live runs through Copilot and Claude. Start with [REPORT.md](REPORT.md).

Why it was replaced:

- 48 of its 49 tasks expect at most one command, and current models answer some of its
  hardest traps correctly.
- It scored command text. The scenarios that replace it check a working network.
- Its live runs relied on Copilot's per-prompt pricing, which ended.

Notes for anyone reading the data:

- `data/live_ladder.*` holds only Haiku 4.5: the last run overwrote the four-model results
  that the reports cite. They were recovered from commit `e458d49` as
  `data/live_ladder_2026-05-31*`.
- Commands and paths in these files are relative to this folder.
- The prompts in `.github/prompts/` link to an `AGENTS.md` that isn't here, so that no agent
  takes the old rules for current ones. It is in git history, at commit `9d36c30`.
- `data/skills.json` has 12 of routeros-skills' guides, the set used in these runs.
