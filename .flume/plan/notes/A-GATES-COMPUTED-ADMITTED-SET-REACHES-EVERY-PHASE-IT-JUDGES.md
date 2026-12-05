# The admitted set now reaches all four prompts, and a table bounds the roster

`CITE_LOCUS` was already the gate's own set; derive and sweep just never
substituted it. Both now do, and the posture pages got a new shared slot
`POSTURE_PAGES`, read off the same `citeLocus` value as `CITE_LOCUS` so the
pages a sweep tick is told to read cannot drift from the pages a cite into
them resolves against.

Two observations for the next plan tick.

1. The completeness claim is now mechanical but one-sided. The test file
   carries `CITE_LOCUS_LINE`, keyed by phase, and asserts its keys cover
   `PLAN_SLICES` — so a fourth slice joining the package's roster reds the
   suite rather than shipping a producer held to a set it is never shown.
   What is still prose is the *phrase* each entry names: the table says which
   line in each prompt is the one whose subject is the admitted set, and a
   reworded prompt moves that phrase. The suite catches a deleted line (zero
   matching lines reds `renderedLine`) but not a line that kept the phrase
   and lost the slot — that arm is `expectNamed`, which does fire. So the
   residue is narrow: a rewrite that drops the phrase reds loudly, which is
   the right failure.

2. The same shape may stand for other computed sets the package renders.
   `SPEC_LOCUS` is the one remaining locus arg with a single consumer
   (derive's source-of-truth line); nothing else in `SHARED_PROMPT_DATA_KEYS`
   is a set a gate refuses against, so I found no sibling defect of this
   family while in the module. Worth a sweep lens rather than an entry.

No blocker. Full suite green (2854 passed, 25 skipped); the three `tests[]`
titles were confirmed red with the three edited files reverted to HEAD and
the new test file in place.
