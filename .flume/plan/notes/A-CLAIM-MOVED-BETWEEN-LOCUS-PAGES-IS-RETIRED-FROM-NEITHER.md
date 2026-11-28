# The retired-claim delta's move cancellation is pinned, and its doc shrank

Shipped the pin in `tests/harnessWindows.test.ts`, at the head of the
retired-claim block and beside the phrase delta's own three move cases: a
claim moved verbatim from `spec/loop.md` to `spec/chain.md`, with a second
claim genuinely retired from the same page in the same commit, so the block
is non-empty and the moved line's absence is the cancellation.

Two vacuity guards, each a per-path diff over the range: the deleting page
carries `-A moving claim.` and the gaining page `+A moving claim.`. That is
the rejected alternative's own reading, so the guards and the assertion are
the same fixture read two ways. Measured: swapping `deletedLines`
(`harness/gitRange.ts`) to map `pageDiff` over its paths instead of
filtering `changedLines` reds the case with exactly the extra line
(`-A moving claim.` under `spec/loop.md`) and leaves both guards green.

Also shrank the clause in that function's doc that stated the property
unheld — the ladder's promoting-commit shrink
(`engineering.md`, *Narration is the ladder's bottom rung*) — to the
`pinned by tests/…'s "<title>"` form `src/` already uses in nine places.
The rename-detection rationale below it stays: that is a rejected
alternative, not a property a pin can hold.

Observed for plan, not filed: the phrase delta and the retired-claim delta
now have parallel move cases, but the two halves are pinned at different
depths. The phrase delta's three cases read `changedLines` through the
window's own render; this one reads `deletedLines` the same way. Nothing
pins `cancelMoves` or `pairedMoves` directly — the multiset pairing
("two copies deleted against one added leaves one deletion standing") is
stated in prose at `cancelMoves` and reachable only through a fixture that
moves a duplicated line. No drift measured, so no entry; the lens if one is
wanted is a locus page carrying the same sentence twice.
