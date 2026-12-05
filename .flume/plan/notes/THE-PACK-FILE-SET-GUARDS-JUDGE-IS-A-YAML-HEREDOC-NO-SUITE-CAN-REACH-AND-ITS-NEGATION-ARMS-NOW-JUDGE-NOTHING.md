# The pack file-set judge is committed, and three things the lift turned up

- `tests/helpers/packedPages.ts` now reads the files-list semantics off
  `scripts/check-pack.mjs`, and npm's always-packed set has one spelling
  there — which includes `package.json`, where the helper's own regex named
  only readme/licence. So the page set the citation scan resolves against
  gained `package.json`. Benign (it does resolve in an install, as `LICENSE`
  already did), but it is a widening of that helper's verdict, not a pure
  move.

- The CI step now carries `--import tsx`, because the judge reads `files` in
  the engine's glob dialect (`matchesAny`, src/paths.ts) rather than a second
  one. The structural reader in tests/bin.test.ts derives that requirement
  from the module's own imports, so dropping the src/ import drops the flag
  requirement with it — no remembered constant.

- The default suite still cannot drive a real `npm pack` through the judge:
  the report needs a built dist/, which the unit lane does not assume. So the
  agreement side of that seam is the ci job alone; the arms here are refusal
  cases over fixtures, per engineering.md's scope carve-out. If a lane-run
  agreement case is wanted, it is a laneTests[] line, not a unit one.

- While porting the vacuous-negation arm I hit a real difference between the
  two candidate-root spellings: the heredoc took a negation's root with
  dirname, which happened to handle `!dist/debug.js`; a globless-prefix walk
  hands back a *file* path, and readdir on it throws. Left unhandled, every
  negation naming a file exactly would have read as vacuous while npm was
  honoring it. The walk now stats the prefix, and the "negation npm did not
  honor" arm pins it.
