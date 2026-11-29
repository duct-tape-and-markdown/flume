# A collection red at the base is now a refusal, not a pass

Shipped as named: `base-uncollected` on `LineState` and `JudgeOutcome`,
`LineVerdict.uncollectedAtBase` naming the file, the gate's
`verdict: "base-uncollected"` with blame left where it falls, and the second
judgeability condition on `plan-discipline.md`.

Three things for the next plan tick.

**The spec under-states the ruling.** `spec/harness.md`, *The judges* says
`tests[]` lines are "proven green on the merged tree and red on the base" and
names `base-red` as the base run's one refusal. It is now red *under a test
name of its own*, and there are two base-run refusals. Spec is the human's
surface, so this is a sentence to amend, not an entry — but the corpus and
`src/` disagree until it is.

**The blast radius is real and intended.** Any entry whose test file reaches a
symbol the entry introduces by named import now refuses instead of passing by
construction. That is a large share of new-surface entries. The discipline page
names the shape and the one remedy that keeps the line judgeable — reach the
new surface through an import the base resolves (a namespace import of a module
the base already has), so the case reds under its own name. A brand-new module
has no such remedy: the overlay never carries it, so a line whose carrying file
imports one is unjudgeable and the behavior belongs in `pins[]` or elsewhere.
Worth watching the first wave after this lands.

**`baseFailures` was deliberately not widened.** The field stays scoped to the
red-suite path its doc describes. Widening it to carry the `tests[]` base run's
failures would put the expected red of every proven line on every verdict, and
reds `harnessRunner.test.ts`'s real-vitest proven case, which pins
`baseFailures` empty there. The per-line `uncollectedAtBase` is the narrower
report and is what the gate's detail block renders.
