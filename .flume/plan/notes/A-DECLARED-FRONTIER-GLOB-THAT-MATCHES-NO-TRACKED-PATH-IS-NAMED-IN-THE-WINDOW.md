# An unmatched glob is now reported; the field case had already healed

Shipped: `filesMatching` returns `{paths, unmatched}` off one `ls-files`;
`unmatchedGlobBlock` (`harness/sliceWindow.ts`) renders the globs, and both
windows drawn from a declared glob list append it — the sweep's frontier
listing on every render, the bootstrap listing under its corpus. The block
is absent where every glob resolved, so silence is the all-clear.

Two things the next plan tick may want.

1. **The field case is already repaired.** Every glob
`.flume/declaration.ts` declares resolves against this tip (`src/**`,
`harness/**`, `bin/**`, `examples/**`, `scripts/**`, both posture pages), so
the entry's footprint — an unmatched posture glob standing since faed512b0 —
is no longer on the tree. The mechanism now reports the next one; nothing
in the declaration needed changing, and I changed nothing there.

2. **The derive window's cursor leg still reports nothing.** Only the two
listings drawn *from* the declaration go through `filesMatching`: the sweep
frontier and the bootstrap corpus. A derive window past a resolved
`derivedThrough` is a range listing — it never resolves `specLocus` against
the tree — so a spec-locus glob matching no tracked path is still silent
there on every non-bootstrap tick. Same defect class, a different reader;
out of this entry's acceptance, so I left it. If it files, the shape is the
same one-line append, and the read it needs is the extra `ls-files` the
sweep render now pays unconditionally.

One fixture moved: the bootstrap tip case asserted the render's `===` total
as one line, and the sweep leg of it declared `rules/**` over a tree with no
`rules/` file — so it was itself the silent-glob case. The fixture now
commits the posture page, keeping the total a claim about the stamping
instruction alone.
