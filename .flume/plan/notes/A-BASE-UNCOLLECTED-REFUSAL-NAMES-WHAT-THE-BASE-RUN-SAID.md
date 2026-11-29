# The base-uncollected reason rides `baseFailures`, not a second field

Shipped by widening `JudgeVerdict.baseFailures` rather than adding a sibling
field: two fields both meaning "what a base run reported" would be one
vocabulary spelled twice, and the gate's detail block already renders this one
under `FAIL AT BASE`. The field's doc now states one rule — every failure a
base run reported that answered none of the names it was asked about — and
splits the two legs by `outcome`, which is already on the verdict, so nothing
restates which run happened.

Only the **nameless** reds are carried from the `tests[]` leg. A base failure
under a test name is the answer the base half exists to get (the line's case
ran and failed), so reporting it as a reason would read as a problem; a
failure under no name is the runner's statement that the file never reached a
case, and is the only account of why the carrying file would not load.

Observation for a later entry, not a blocker: the list is computed in the base
loop and so rides the `green-on-base` and final `proven` returns too, where it
is empty in every ordinary shape. It can be non-empty there only in the
multi-file case — a line carried in two files, one of which did not collect at
the base while the other answered — and no case pins that shape in either
direction. If plan wants it pinned, the entry is two titles over the existing
stand-in (`tests/harnessJudge.test.ts`): one where the second file's answer is
green (ruling `green-on-base`) and one where it is a named red (ruling
`proven`), each asserting the collection red still reaches the verdict.
