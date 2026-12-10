# An entry-cap overrun reverts a finished plan tick, and the check that would catch it is never run

Raised from `inbox/2026-12-10-a-cap-overrun-costs-the-whole-plan-tick.md`
(operator session). The record asks one thing: where is the cheapest
deterministic catch? The research is below; the fork that is left is yours
because three of the four candidate homes are pages no phase writes.

## What stands, measured on this tree

Every **schema** revert in the verdict history is an entry-cap overrun, and
every one of those is `notes` over 500:

| at | slice | cost | violation |
| -- | ----- | ---- | --------- |
| 2026-09-30 | plan-derive | $2.77 | `notes` over 500 |
| 2026-10-23 | plan-inbox | $2.51 | `notes` over 500 |
| 2026-12-10 | plan-sweep | $13.88 | two `notes` over 500 |

(`tick-verdicts.jsonl`, each with `committed: false` and one invocation —
the tick had finished its work.) The other four `pending-gate` failures in
that history are entry-claim collisions, a different shape. temper hit the
same class the same day: a `summary` at 208 against 200, $7.27.

The caps are stated where the agent reads them — the schema block the slice
prompts render, and `plan-discipline.md` says plainly that an overrun reverts
the whole tick. The agent knew the cap and miscounted; counting characters by
eye is not a reliable act. `flume check` runs the same decode the gate runs
(`spec/cli.md`, the `check` bullet: "the real parse … the same refusal the
next tick would have bought with an invocation"), read-only, over the working
tree, for no agent spend. No prompt and no hook runs it.

## One option the corpus already rules out

**Not: a line in the slice prompts.** `spec/chain.md`, *The builtin gates*
closes the `shellGate` bullet by naming the mechanism instead — a gate
declares `command`, "which the harness block shows the agent beside the
gate's name … so a chain wanting the agent to self-check before committing
does not restate the command in its prompt from a parallel constant." The
prose option is the one answer the corpus ranks, and it ranks it last.

## The asks

**(a) `pendingGate` carries the command that reproduces it.** Today the
harness block renders `pending-gate (afterCommit)` as a name alone, because
the gate declares no `command`. Two spellings, and the corpus ranks neither:
**(a1)** the engine declares it, which means the engine spelling an
invocation it does not run — `Gate.command` is documented as "the `cmd` and
`args` it will run", pendingGate spawns nothing, and `flume check` is not how
this repo invokes it (`pnpm flume check`); **(a2)** `PendingGateOptions`
gains the field, so the consumer spells its own invocation and the engine
only renders it. Either way this is an **affordance, not a catch**: the agent
may still skip it.

**(b) A catch at the write.** A `PostToolUse` hook in `.claude/settings.json`
(through `.temper/`) matching a write under `.flume/plan/pending/` and
running the parse. Narrowest and deterministic for the actor that actually
overruns; the repo already runs four temper hooks of exactly this shape, so
the infrastructure cost is a matcher and a command. Provider-specific — and
note what `ee3f030` ruled and what it did not: it ruled out a deny-mod as an
*engine* mechanism ("the fence must hold for every `Agent`, where a mod holds
for one provider"), which says nothing against this repo's own local hook,
since every tick here is already `claude -p`.

**(c) A `pre-commit` git hook running `flume check`.** Deterministic for
every actor and every provider, and the engine's worktrees share the
repository's hooks dir, so every tick inherits it. Needs `core.hooksPath`
wiring (a `prepare` script) — and carries a real hazard: `check` judges the
**whole** queue, so one broken entry blocks every commit, including the
plan-inbox commit whose whole job is repairing a queue that did not parse.

**(d) Accept it.** $19.16 over ten weeks, three ticks.

**Rejected on the measurement: raising the `notes` cap.** All three reverts
here were `notes`, but temper's was a `summary` at 208 — the class is
eye-counting, not the number. Raising a cap trades the per-tick token tax the
caps exist for and leaves the class intact.

**Recommendation: (b), with (a2) if you want the harness block to carry the
command too.** (b) is the only candidate that is both deterministic and
already provisioned, it cannot wedge the loop the way (c) can, and it acts at
the one act that is wrong — the write — rather than at the commit that has
already paid for the tick.
