# A clean-exit wall now has a second bound, and *The default `handoff`* still says the run's budget is its only one

`spec/harness.md`, *The default `handoff`*, closes its exceptions paragraph
with:

> a slice that exits clean every tick records none, since a clean exit is not
> a failure, and the run's budget is its only bound.

Since `640c9c67b` keyed the build hold-back on the record rather than on the
phase that just ran, the paragraph's two exceptions compose, and that sentence
is no longer true for one slice:

- the first exception withholds the slice that just ran and committed nothing;
- the second withholds build while an inbox record stands on the tip,
  whichever phase ran.

So a drain tick that exits clean over a record it cannot route is excluded by
the first while the second withholds build. A run with no other live slice
hibernates with the record standing — well before the budget.

**This is the ship target, not drift.** *The phases* rules exactly that
outcome ("the run hibernates with the record standing rather than building
past it"), the behavior agrees with it on the tree, and the site narrates the
composition citing that section. Nothing is broken. What disagrees is the
sibling sentence above, which a reader meets first and reads as "a
clean-exiting slice runs until the budget ends the run".

## The fork

1. **Sharpen the sentence, pointing at *The phases*.** Something like: "…and
   the run's budget is its only bound, except where the record exclusion
   above withholds build and no other slice is live, which hibernates the run
   (*The phases*)." One clause, no new rule, and it does not restate the
   other section's ruling.
2. **Leave it.** The sentence's subject is the repeated-failure backstop —
   what a clean exit does *not* record — and the hibernation is a different
   mechanism the neighbouring paragraph already rules. A reader who follows
   the exception to *The phases* gets the whole answer.

**Recommendation: (1).** The composition is two sentences apart in the same
section, and the cheap clause is what keeps a reader from deriving the wrong
bound from the nearer one. `spec/` is the human's lane either way.

Raised from `.flume/plan/notes/THE-HANDOFF-WITHHOLDS-BUILD-ONLY-AFTER-A-BUILD-TICK-SO-A-WAVE-OPENS-OVER-A-RECORD-A-PLAN-TICK-LEFT-STANDING.md`,
whose shipping tick declined to touch the spec itself.
