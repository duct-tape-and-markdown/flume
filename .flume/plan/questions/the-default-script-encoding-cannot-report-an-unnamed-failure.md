# The default script encoding cannot report a failure over unnamed ground

A build tick's note (`SCRIPT-RUNNER-REPORTS-A-FAILED-NAMED-CHECK-AS-A-RUN-FAILURE`)
left this for plan after shipping the `red` verdict word. It needs a spec
ruling before any code can land, so it is here rather than in the queue.

## The gap

`spec/harness.md`, *The runner interface*, states two things that do not meet:

- The `run` clause, binding on **every** runner: "every failure the run met
  is reported beside them" — the per-name answers.
- The script runner's default reader, two paragraphs down: "The default
  reader takes **one verdict line per name** from stdout", with the fields
  enumerated (name, carried, the carrier's file, or a red check's file and
  failure).

Every line in that encoding answers a requested name, so a failure the
validator met over ground no requested name asked about has no line to ride.
`harness/scriptRunner.ts` is faithful to both sentences and says so in its
header (lines 69-74): a line answering no name is refused by the
reconciliation as "a name nobody asked about", and the stated escape hatch is
a declared reader, since `ScriptVerdicts.failures` requires no entry to answer
a name. So a consumer who declares nothing gets a runner that cannot satisfy
the clause it sits under, and the only signal is hover text.

## Why it is not merely cosmetic

The judge's own rulings consume failures over unnamed ground, all three in
*The judges*:

- "A merged suite red only in files the span never touched is re-run at the
  base; failing there too, the judge refuses with `base-red` rather than
  blaming the span." For a default-reader consumer no such red ever arrives,
  so the `base-red` path is unreachable and a real regression outside the
  entry's named lines ships green.
- `base-silent` "carries that run's own reds under names no line carries" —
  a field the default encoding can never populate.
- `ok` is read off `failures` alone (`reportOf`), deliberately never off exit
  status, so an empty `failures` *is* the green run.

That is a vacuous regression verdict over load-bearing machinery for every
consumer taking the default, which is the bar an entry clears. What stops it
being an entry is the lever, not the severity.

## Why this is the human's and not a plan entry

A line form answering no name contradicts "one verdict line per name" and
carries a field set — a file and a failure, no name — that the spec fixes
rather than leaves to spelling. `spec/` is the human's maintenance surface
(`.claude/rules/spec-plan-build.md`), so the widening cannot be derived from
the corpus as it stands. The note reached the same wall and left the form
unbuilt rather than invent it.

## Options

1. **Fix a fourth form in the spec, then widen the default reader.** *The
   runner interface* gains the failure line answering no name; a package entry
   then adds the form to `readVerdictLines` and the refusal that currently
   rejects it. Cost: one spec sentence and one entry. Gain: the package's own
   default meets the clause it implements, and `base-red` works for a script
   consumer the way it works for a vitest one.

2. **Rule the default deliberately narrow and say so where a consumer
   chooses.** The spec states that the default reader answers only the
   requested names, and a validator whose checks reach further declares a
   reader. Cost: the shipped default stays non-conforming to the `run` clause
   by design, which is a sentence the spec has to carry without reading as a
   defect. Gain: no encoding change, and the hatch already exists.

**Recommendation: option 1.** Option 2 asks the spec to bless a default whose
whole purpose is "declare nothing and be judged correctly", and the judge
section already spends three rulings on failures this default can never
report. The fourth form is small — `flume<TAB><word><TAB><file><TAB><failure>`
with no name field — and the verdict word is already read before the line's
width is held to anything, so a fourth width costs no re-architecture.

## Foreclosed, not open

- **Reading the command's exit status** when the report names no failure.
  Refused by `.claude/rules/engine-boundary.md`, *Told, not inferred*:
  non-zero-with-nothing-reported is intent inferred from a side effect. The
  module header already states this decision with its cite, and `reportOf`
  documents that the status was never the verdict.
- **Restating the narrowness in `docs/CHAIN-AUTHORING.md`.** Its runner
  section describes the default's per-name lines and then defers: "what such
  a line looks like is on `scriptRunner`'s own hover text, which is where it
  is spelled." Adding one property of the encoding back into the page
  contradicts that deferral and restates a sibling
  (`.claude/rules/spec-writing.md`, *The spec does not restate a sibling*).
  If option 2 wins, the doc line follows from the spec sentence, not instead
  of it.

## Who pays today

Nothing in this tree: `.flume/declaration.ts` declares `vitestRunner`, and
`examples/` declares no runner at all. The exposure is downstream consumers of
the published package (0.24.0), for whom the script runner is the documented
"declare one command and be judged" path.

## Checked this tick

`spec/harness.md` *The runner interface* and *The judges* read in full;
`harness/scriptRunner.ts` read end to end (header, `readLine`,
`readVerdictLines`, `answersFor`, `reportOf`); `docs/CHAIN-AUTHORING.md`
runner section read; the queue checked for a standing entry over the script
runner (none — the three standing entries are the gates' base reads, the win32
deep queue, and the `home` field); the questions index checked for a sibling
(none).
