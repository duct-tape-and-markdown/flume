# Which surface forbids a hooks bypass, now that the engine cannot pin it?

A build tick (entry `THE-PRIOR-ATTEMPT-BLOCK-SPELLS-A-BLAMED-PATH-AS-ONE-LINE`,
2026-11-27) committed with `git -c core.hooksPath=/dev/null commit`, probed
`core.hooksPath` and the hooks dir, then `git reset --soft HEAD~1` and
recommitted. Its candidate was later discarded by an unrelated `afterMerge`
failure, so nothing landed through the bypass, and this repo declares no hooks.
A consumer chain with hooks would have shipped a commit that skipped them.

`-c core.hooksPath=/dev/null` is `--no-verify` by another spelling, which
`CLAUDE.md`'s Non-Negotiables forbid by the flag's name only.

**The engine lever is refuted by measurement** (git 2.43, linux, this tick): a
command-line `-c core.hooksPath=/dev/null` overrides both env config forms —
`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` and
`GIT_CONFIG_PARAMETERS` — and the commit lands with the hook unrun. The engine
spawns the agent and owns its env, and that env cannot hold this. Nor can a
gate: no commit records whether its hooks ran. Prose is the only rung left
(`engineering.md`, *Narration is the ladder's bottom rung*).

Two homes, different audiences:

- **A — widen the Non-Negotiable in `CLAUDE.md`** from the flag to the class:
  anything that keeps a repo's hooks from running, `--no-verify` and
  `-c core.hooksPath=…` alike. Reaches this repo's ticks, which load it every
  invocation; reaches no consumer. The human's lane.
- **B — the harness package's build prompt states it.** The only home a
  consumer chain loads — its own `CLAUDE.md` carries none of flume's rules.
  Build's lane, so it files as an entry. Costs a directive in a prompt beside a
  rule, which that same section calls drift.

**Recommendation: both, split by audience.** A is the fix for the observed
incident — the agent had the narrow wording and found a spelling outside it, so
the wording is what failed. B is the only thing that reaches a consumer, and it
avoids the drift by pointing at the posture rather than restating it: one line
naming hooks as the repo's own check, with the class named once in A.

Open for the human: whether B is worth a prompt line at all given flume itself
runs no hooks, and whether the class is stated as "hooks run" (positive, what
build must leave true) or as a list of forbidden spellings (which the next
spelling escapes again).

Source: plan-inbox drain of `.flume/inbox/2026-11-27-a-build-agent-committed-with-hooks-disabled.md`.
