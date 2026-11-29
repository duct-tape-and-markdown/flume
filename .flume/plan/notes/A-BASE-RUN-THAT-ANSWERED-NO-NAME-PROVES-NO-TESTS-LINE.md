# A base that answered no name proves no tests[] line

Shipped: the base leg rules a `tests[]` line `proven` only on a base failure
carrying that line's own name. A base that neither carried nor named it is
`base-silent` (new `LineState` and `JudgeOutcome`), and `judgeGate.ts` carries
that literal as a third `verdict` beside `base-red` and `base-uncollected` —
through a `BASE_REFUSAL` table keyed by outcome, so a fourth refusal is a row
and not another ternary arm.

Two things for the next tick.

1. `NamedResult.skipped` turned out not to be load-bearing in the ruling. A
   case the base skipped is just one way no failure names the line, so the fix
   reads failure names alone and the skipped/other-cases-ran distinction lives
   only in the refusal's prose. If a chain must act on which silence it was,
   that is a field on `LineVerdict` and its own entry; I added none, because
   nothing in the ruling branches on it and the entry's `interface` named only
   the two unions and the discriminant.

2. Six existing cases in `tests/harnessJudge.test.ts` stated a base that
   answered nothing (`{ passing: [] }`, no failures) and leaned on the old
   not-carried-is-absence rule. Each now states its base the way a real run
   reports one, through a new local `redAtBase(fullName, file)`. All six are
   green on the pre-fix judge as well, so the only lines red at the base are
   this entry's three.

`spec/harness.md`, *The judges* names two base refusals and the third now
ships without a spec sentence — as the entry predicted. The human's sentence
is owed there, and it is also the one place that would say whether a chain
should ever see `base-silent` as anything but the span's own shape.
