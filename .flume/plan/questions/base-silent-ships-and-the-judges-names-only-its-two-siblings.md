# `base-silent` ships, and *The judges* names only its two siblings

`spec/harness.md`, *The judges* states the condition red rests on — "red means
the base answered the line under its own test name and failed it" (4de705ae,
your answer to the question 35c0408d opened) — then names the two refusals that
condition produces: `base-red`, for a merged suite red only in files the span
never touched, and `base-uncollected`, for a base run that never collected the
line's carrying file. A third refusal now ships and the section names it
nowhere.

**Verified on disk this tick.**

- `LineState` and `JudgeOutcome` (`harness/judge.ts`) carry `base-silent`: a
  `tests[]` line carried on the merged tree whose carrying files the base run
  *did* collect, and which no failure there named. The case was skipped at the
  base, or reported nothing under that name — either way the base said nothing
  about the behavior, and reading the silence as an absence would rule the line
  proven over a question nothing answered. A line the base *did* carry is
  `green-on-base`, unchanged.
- The gate carries that literal as a third `verdict`, through a `BASE_REFUSAL`
  table keyed by outcome, so the gate row a consumer's chain reads can say
  `base-silent` today.
- Blame stays on the span, as with `base-uncollected`: the span named a line
  its base said nothing about.
- Shipped by 6245fca9 (`A-BASE-RUN-THAT-ANSWERED-NO-NAME-PROVES-NO-TESTS-LINE`),
  pinned in tests/harnessJudge.test.ts.
- **The shipped surface documents it twice as of a6c3a5dd**
  (`A-BASE-SILENT-REFUSAL-REPORTS-WHAT-THE-BASE-RUN-DID-SAY`), which carried
  the base run's unanswered reds onto the refusal: the gate's module doc now
  states the refusal and its repair, *and* that both base-run refusals carry
  what that run said under names answering no line, on the detail block
  (`harness/judgeGate.ts`). So the hover text a chain author reads names
  `base-silent` in two places where *The judges* names `base-uncollected`
  alone of the two. Nothing re-opens on its own: the ship introduced no new
  discriminant, so the fork answered below stands as answered.

Not an entry: `spec/` is yours, and no phase may write it. The derive slice
already said the sentence was owed — ef5bae02, "a third is now entailed; naming
it in prose is the human's" — and its cursor stands past 4de705ae, so nothing
re-opens the section on its own. This drain is the last surface that sees it.

## What I would write, derived rather than asked

Your ruling on this very section one iteration ago was: name the verdict,
because it is surface a chain branches on, and state it as a condition rather
than a count (`engineering.md`, *Narration is the ladder's bottom rung*, "A
count is a meaning, never a token"). Applied here that is one sentence beside
the `base-uncollected` one:

> A base run that collected the line's file and answered nothing under the
> line's own name — a case it skipped, or one it reported nothing about —
> proves the line no better: the judge refuses with `base-silent`, carries
> that run's own reds under names no line carries, and leaves the blame on
> the span.

The carrying clause is a6c3a5dd's doing, and it is the half worth saying
rather than the symmetry: the `base-uncollected` sentence already states what
that refusal names on the line's verdict, and once the base checkout is
reclaimed the reds beside a silence are the whole account of the run behind
it. Drop the clause if you would rather the spec state the verdict and leave
each refusal's payload to the hover text — the two sentences then read alike,
and the gate doc carries the difference.

The section carries no literal count today, so a third sentence costs it
nothing but its own length.

## The one fork the shipping tick raised, with my answer

It asked whether a chain should ever see *which* silence it was — a case the
base skipped against one that reported nothing. **Recommendation: no, and the
sentence should not split them.** Nothing in the judge or the gate branches on
the distinction, so a `LineVerdict` field carrying it is public surface with no
consumer (`engineering.md`, *An export earns its consumer*); and the two
silences a chain can already act on are told apart —
`base-uncollected` names the file that never ran, `base-silent` names none. A
consumer that needs the finer split files for it then, against a real caller.

Source: build note `A-BASE-RUN-THAT-ANSWERED-NO-NAME-PROVES-NO-TESTS-LINE`,
from the tick that shipped the entry.
