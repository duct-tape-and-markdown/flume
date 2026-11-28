# Two warrants were misattributed; two were wrong about the mechanism's reach

All four sites re-verified on disk; all four decisions left as they were.

Two were plain misattributions, fixed by naming the holder: `touchedPast` ->
`answeredPast` (the fail-open doc and the bound both live there, and the
sweep's `armedPast` takes the same bound, so one name covers both slices), and
`readCursorBounded` alone -> that plus `readPlanStateBounded`, the sweep's leg.

Two are warrants whose mechanism reaches *less* far than the sentence claimed,
so the respelling had to state the limit:

- `movedRails` (`harness/declaration.ts`): `canonicalRail` sorts object keys
  and drops absent fields but KEEPS list order (probed). So the old example,
  "a glob list reordered by the formatter ... is not a move", was backwards: a
  reorder reads as a move and the rails gate refuses the commit. Encoded as
  the strict direction taken on purpose. If that is wrong -- a reordered fence
  costing a build tick its commit -- the fix is sorting arrays in
  `canonicalRail`, a behavior change and not this entry's.
- `sweepStaleWorktrees` (`src/worktrees.ts`): `deleteBranch` uses `update-ref
  -d` and reads the checked-out refusal off `worktree list`, so no `branch -D`
  refusal exists to order against. Both of `removeWorktree`'s success legs
  already clear the registration of a tree this sweep took down (the fallback
  prunes itself), so the only registration the sweep's prune clears before the
  reap is a stale one no removal leg took down -- a crashed predecessor's. The
  ordering is still right; its warrant is narrower than it read.

`CursorFieldsOf` (`harness/planState.ts`): optional `retiredThrough` is
excluded because `string | undefined` does not extend `string` under
`exactOptionalPropertyTypes` (probed), and `-?` keeps `undefined` out of the
union (probed). Both wanted; now stated.

Comment-only, so no test ships. Full suite and the citation pin green.
