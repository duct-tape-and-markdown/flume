# The red verdict word, and the failures the encoding cannot reach

The default encoding's third word is `red`:
`flume<TAB>red<TAB><file><TAB><failure><TAB><name>`, one field wider than
`pass`/`fail`, with the name still running to the line's end. The verdict word
is read before the width is held to anything, so both widths coexist; `fail`
kept its meaning and its empty file field.

Two things for a next plan tick:

1. **A failure met over ground no requested name asked about is outside the
   default reader's reach.** Every line answers a name, and a line answering
   none is refused as a name nobody asked about. The `run` clause says *every*
   failure the run met is reported: that holds for a declared reader —
   `ScriptVerdicts.failures` requires no entry to answer a name — but the
   shipped line encoding can only report red checks the judge asked about, so
   a validator whose unrelated check went red reports a green run through it.
   A failure line answering no name is the obvious widening; I left it unbuilt
   rather than invent a fourth form the spec fixes no fields for.

2. **`ScriptReader` is now `(report) => ScriptVerdicts`**, not
   `(report) => NamedResult[]` — a breaking change on the declared-reader
   seam, edited in place per clean-slate posture. `ScriptVerdicts` is exported
   from `harness/index.ts` and named in `docs/CHAIN-AUTHORING.md`.

The fixture validator in `tests/harnessRunner.test.ts` now answers with all
three words (declared + source matches = pass, declared + source does not =
red, undeclared = fail), so the base run in "runs its command once per
operation" reports a red check for `MERGED_ONLY` where it reported an
uncarried name before. That test's `carried` assertions were unaffected and
nothing there read `ok`.
