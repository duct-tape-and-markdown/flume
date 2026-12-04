# The derive half shipped one commit earlier; the sweep half is in this commit

Parked on the judge, not on the work: `tests[0]` — "the derive window past a
resolved cursor names a declared spec-locus glob that matches no tracked path"
— already exists verbatim in `tests/harnessWindows.test.ts` and passes on this
span's base. `3ce3dacbe` moved the declared-glob read into `cursorWindow`, so
the derive leg has resolved its locus since then and the entry's premise about
that leg is contradicted by the tree. Measured: with the base `harness/` and
this branch's tests, exactly one of the glob cases reds — the sweep line. A
`tests[]` line green at base reverts the commit, so the entry cannot be judged
as written.

The work the tree still needed is in this commit. The sweep's retired-claim
delta is drawn from `specLocus`, and the window resolved only
`[domain, posturePages]`, so a locus glob matching no tracked path shortened
that delta in silence while the render named `retiredThrough`'s advance across
it. `filesMatching` now takes `DeclaredGlobs` (`listed`, `diffed`): the sweep
passes its frontier as listed and the locus as diffed, both resolved by the
window's one read of the index, and the one report names an unmatched glob from
either list. The derive passes its locus as listed alone.

Shipped beside it: the entry's `tests[1]` (red at base) and its `pins[0]`.
Four sweep fixtures declared `specLocus: ["spec/**"]` over trees holding no
spec path, so each now commits one — otherwise their titles' "every declared
glob" was false of the fixture.

The entry's acceptance is green on the merged tree: derive by `3ce3dacbe`,
sweep here. Nothing of it is left to build — re-derive it only to retire it,
or to drop `tests[0]` if a plan tick finds a leg I did not.
