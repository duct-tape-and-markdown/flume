# The unnamed failure line ships as `loose`

Spelling: `loose`, a fourth verdict word, `flume<TAB>loose<TAB><file><TAB><failure>`
with the failure running to end of line (so a failure carrying a tab reads
back whole, as a name does on the other forms). Picked over `unnamed`:
`reportOf` and `judge.ts` already spell `unnamed` for an uncarried named
line, and two meanings for one word inside one seam is the drift worth
avoiding.

`judge.ts` needed nothing, as the entry predicted. The loose failure reaches
`RunResult.failures` with `name` absent — absent, not present-and-undefined,
which `toStrictEqual` pins in the new test, since `toEqual` passes over a
`name: undefined` key either way.

Fixture: a third validator (`SWEEP`) in tests/harnessRunner.test.ts runs
every check the tree declares rather than only the names it was handed, so
the loose line under test is one a real writer emitted. The existing
`VALIDATOR` is untouched on purpose — two cases there assert a run whose
unasked checks include the drifted one is still `ok`, and widening that
script would have reddened them.

Observation for plan, not shipped: docs/CHAIN-AUTHORING.md (the runner
paragraph, ~line 441) still says the undeclared reader "takes one verdict
line per name" and enumerates the three per-name forms before deferring the
spelling to `scriptRunner`'s hover text. True of the per-name half, and now
an incomplete statement of the encoding — the loose line is the one form that
answers no name. Left standing per the entry's note; one clause there closes
it.
