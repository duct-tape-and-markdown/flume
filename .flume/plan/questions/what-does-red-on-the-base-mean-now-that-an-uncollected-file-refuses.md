# What does "red on the base" mean, now that an uncollected file refuses?

`spec/harness.md`, *The judges* states the `tests[]` proof flat — lines "are
proven green on the merged tree and red on the base" — and names `base-red` as
the one refusal a base run produces. 901abf27 (shipped at 984a7fdd) made both
halves narrower than the judge is, so the corpus and `src/` disagree until a
sentence moves. The spec is the human's surface, so this is not an entry.

**Verified on disk this tick.**

- `JudgeOutcome` (`harness/judge.ts`) carries `green-on-base`, `base-red` and
  `base-uncollected`, the last documented there as "the third refusal a base
  run produces, and the one the span is still answerable for".
- A line now rules `proven` only where the base **answered it under a test
  name of its own**. A base run that never collected the line's carrying file
  rules `base-uncollected`, names that file on the line verdict
  (`LineVerdict.uncollectedAtBase`), and the gate carries
  `verdict: "base-uncollected"` with blame left on the span — unlike
  `base-red`, which the section already says the judge declines to blame the
  span for.
- `harness/prompts/plan-discipline.md` already carries the matching
  judgeability condition (a line is judgeable only when its carrying file
  loads at the base), shipped in the same commit. That page is build's lane
  and needs nothing; only the spec sentence lags.

Why it matters beyond tidiness: *The judges* is the section an entry's `per`
cite sends a build tick to for what a `tests[]` line is proven against, and
`JudgeOutcome` is surface a consumer's chain reads off the verdict row. A
reader of the section today learns one base-run refusal where the gate emits
two, and learns "red on the base" as a property of the suite rather than of
the line's own name.

## Options

1. **Amend *The judges* to state the condition.** "Red on the base" becomes
   *answered at the base under the line's own test name*, and the section
   names `base-uncollected` as the verdict a base run that could not collect
   the carrying file carries, with the blame staying on the span. Keeps the
   judge's whole contract in the one section a `per` cite resolves to.
2. **Leave the section as the shape of the proof and let the discipline page
   carry the refusal.** Nothing to write; the condition is already shipped
   where plan reads it. Cost: the spec stays wrong for a chain author reading
   the judge's contract, and `spec-writing.md`, *One truth, in the present
   tense* calls that a defect in one of the two.
3. **Relax the sentence instead of extending it** — "the judge refuses a line
   the base could not answer" — naming no verdict at all. Cost: the verdict
   value is public surface a chain branches on, and the section stops being
   the place to learn it.

**Recommendation: 1, stated as a condition and not as a count.** The verdict
names are public surface, which `spec-writing.md`, *A claim names behavior,
never location* admits; what to avoid is the phrasing "the two base-run
refusals", which `engineering.md`, *Narration is the ladder's bottom rung* ("A
count is a meaning, never a token") leaves accurate only by hand — the same
trap the note that raised this took. 3 is 1 with the surface dropped, and 2
leaves a `per` target saying something the judge does not do.

Source: build note `A-BASE-RUN-THAT-NEVER-COLLECTED-ITS-FILE-RULES-NO-TESTS-LINE-PROVEN`,
from the tick that shipped the entry.
