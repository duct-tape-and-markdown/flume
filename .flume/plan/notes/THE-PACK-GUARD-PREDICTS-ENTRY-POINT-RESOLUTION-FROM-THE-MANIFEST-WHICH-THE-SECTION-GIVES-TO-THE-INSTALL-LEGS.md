# The entry-point predictor is retired; two probed facts left with it

Landed: `scripts/check-pack.mjs` reads `main` and `bin` only, as the paths npm
packs from a field; the `exports` and `types` reads, the `EntryPoint` shape,
the `absent` arm and the green line's entry-point count are gone. `PackRule`
shrank from four fields to three — `packed` was true for every surviving rule
(dead plumbing), and `publishedBy` collapsed to `stated`, the one fact an arm
still consumes: under-inclusion is a claim about what the list asked for, so a
field-packed path attributes and earns no `empty` verdict.

Two observations for the next derive.

1. **The exports map now has one reader, and it is a narrower one.**
`tests/helpers/exportGraph.ts` collects string leaves recursively. It has no
subpath-pattern arm: a `"./f/*": "./d/*.js"` key reaches it as the literal
`./d/*.js`, which resolves to no emitted file. The manifest declares no
pattern today, so nothing is wrong — but the fold the retired reader carried
(`*` in a target is a string replacement whose fill may carry `/`, probed on
node v22.23.5) is no longer written anywhere in the tree. If a pattern is ever
added to the map, that is where it bites, and the fact needs re-probing or a
`platform-facts` topic.

2. **Two retired cases were the only pins on npm's non-packing fields.**
`tests/packGuard.test.ts` lost the `types`/`exports` arms. The surviving
`a packed path answering only an exports target is reported as
over-inclusion` keeps the direction that still matters — a published path the
list never asked for is caught as over-inclusion — and asserts no rule reaches
it, so a reinstated manifest read reds there. The probe behind it (npm packs
from `main` and `bin` and no further field, npm 10.9.9 / node v22.23.5) stays
cited at `fieldPackedPaths`.

`.github/workflows/ci.yml`'s guard step needed no change: its comment still
describes what the judge does.
