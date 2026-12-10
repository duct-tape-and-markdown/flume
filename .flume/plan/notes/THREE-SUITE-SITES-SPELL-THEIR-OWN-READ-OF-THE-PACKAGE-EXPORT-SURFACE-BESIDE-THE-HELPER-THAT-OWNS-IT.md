# The export surface has one reader; a fourth walk was folded with it

Shipped as named: `exportSubpaths` and `subpathExports` on
`tests/helpers/exportGraph.ts`, and the three sites ask them.

Two things the next plan tick should know.

**A fourth site walked the same map.** `entryPathsOf`
(`tests/harnessPackaging.test.ts`) walked `exports` leaf by leaf for a
different verdict — which artifacts the tarball must carry, `main` and
`types` included. The entry's acceptance says no other test module parses
the map, so the leaf walk ships public (`exportLeaves`) and that site reads
it; the fields beside the map and the emit the paths resolve against stay
its own. The family is therefore closed at four readers, not three.

**The probe pin moved alphabet, and the two agree exactly.** It built its
own program over `src/index.ts`/`harness/index.ts` — the sources. The
helper reads the declaration emit, which is what the probe's own typecheck
resolves. Measured before landing: both subpaths yield an identical
name→is-value map (139 names at `.`, 124 at `./harness`, zero divergence),
so the move is faithful and is the stricter read. Verified the pin still
bites: swapping a value import in the CI probe for the type-only `Chain`
reds it with `exports no value by that name`.

Two shapes the readers now refuse that no site previously noticed: an
`exports` map whose keys are conditions rather than subpaths (npm's
root-only spelling, folded onto `.`), and a `types` target nested under a
condition, which the old top-level-only read would have dropped from the
probe-coverage verdict silently.

`subpathExports` runs the real emit, so `bin.test.ts` memoizes it across
its two probe cases the way `tests/exportConsumers.test.ts` does. Lane cost
is one extra emit (~3s), the default lane is green (2933 passed).
