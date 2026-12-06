# The published set landed; a second exports reader stands beside it

Shipped as the entry asked: every `exports` target (bare string, subpath map,
nested conditions, fallback array, subpath pattern; a `null` target publishes
nothing) and `types` ride the rule list as published entry points carrying
`publishedBy` (the field, down to the key) and `packed: false`, while `main`
and `bin` keep `packed: true`. `stated` is gone - it said
`publishedBy === undefined`.

**A second reader of the same map.** `tests/helpers/exportGraph.ts` carries
its own `exportTargets`: string leaves only, no field labels, no pattern
fold. Two spellings of one semantics now, where the pack guard is the
declared home for manifest reading; a third is the cohesion trigger
(`engineering.md`, *A module is one job*). Not unified here because
exportGraph resolves each target onto an emitted `.d.ts`, and the `*` to `**`
fold below would change what it matches - a behavior change outside this
entry.

**Probes, this host, npm 10.9.9 / node v22.23.5.** A manifest whose
`exports`, `types` and `module` reach four files outside the listed directory
packs none of them, confirming the entry's note: published and packed are
different sets. And node resolves `p/f/nested/a` through
`"./f/*": "./d/*.js"` to `d/nested/a.js`, so a pattern target's `*` is a fill
that may carry `/` - hence the fold to `**`. `module` stayed out: no resolver
node or npm ships reads it, so nothing publishes through it.

**The two pins cannot run at a base**, because their non-vacuity scaffolding
asserts `publishedBy`, which the pre-fix tree has no field for. Pins reach no
base run, and the properties they name did hold there; flagged in case a
future reader expects pin bodies to be base-compatible.
