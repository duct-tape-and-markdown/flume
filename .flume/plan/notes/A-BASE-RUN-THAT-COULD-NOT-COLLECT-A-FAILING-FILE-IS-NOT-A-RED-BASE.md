# The red-suite leg now reads the same partition the tests[] leg does

`uncollectedFiles` is shared by both legs that ask a base, so the collected
read has one home. The red-suite leg rules `base-red` only on failures the
runner reports collected; an uncollected-only base run rules `suite-failed`,
carries those failures on the verdict, and its message names what would not
load instead of claiming those files ran green there. The gate's detail block
already rendered `baseFailures` generically, so `FAIL AT BASE` lines now reach
a `suite-failed` refusal with no `judgeGate.ts` change.

Two things for plan.

**The base-red message counts and first-of changed with no pin.** Both now
read `redAtBase` rather than every base failure, so a mixed base run reports
"1 failure(s) there" and names the collected red as its first. That is the
honest count — an uncollected failure is not a red anything observed there —
but the entry's `pins[]` line buys only the outcome, and a pin asserting the
count would have been red at the base. Unpinned message precision; file it if
you want an arm.

**`spec/harness.md`, *The judges* underdetermines this leg.** It says a merged
suite red only outside the span's footprint is re-run at the base and "failing
there too" rules `base-red`. The `tests[]` leg's sentence beside it is sharp
about collection — "a base run that never collected the file carrying a line
answered nothing for it" — and this one is not. The ruling here is entailed by
`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*, which
is the entry's `per`, so nothing was invented; but the spec sentence reads as
if any base failure were enough. A human may want it to say the same thing
about this leg that it already says about the other.
