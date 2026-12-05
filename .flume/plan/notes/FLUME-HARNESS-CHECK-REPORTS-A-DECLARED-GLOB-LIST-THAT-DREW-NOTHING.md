# check ships as a bin verb; the why-silent prose went to two other sites

- The verb is `harness/check.ts` (`harnessCheck` + `checkReport`), reached
  through a `VERBS` table in `harness/cli.ts`, so the unknown-verb and
  no-arguments refusals read off the table, not off `init` by name.
- The tip read is new: `unmatchedAtTip` (`harness/gitRange.ts`) lists
  `ls-tree -r HEAD` once for all the declared lists and shares the per-glob
  judgement with `filesMatching` (`unmatchedIn`). Windows keep the index; the
  verb reads the tip.
- The entry predicted `harness/sliceWindow.ts` for "the liveness check says
  why the wake stays silent". No glob-driven leg decides there: both slices'
  legs go through `answeredPast` (`gitRange.ts`), so the paragraph landed
  there, pointing at `unmatchedGlobBlock`. The predicted
  `tests/cliHelp.test.ts` case sits with the rest of the verb in
  `tests/harnessCheck.test.ts`, which drives the real bin under tsx.
- **The first attempt was reverted base-silent, and the cause was hook
  placement, not the work.** Both fixture runs and the four-list vacuity pin
  sat in a `beforeAll`; at the base the verb is an unknown command, the hook
  threw, and vitest reported that against the suite — so no case failed under
  its own name and all five lines read as silences. The runs are now memoized
  promises awaited in each case body, with the pin in a helper the body calls,
  and the five titles each red at the base under their own name,
  measured in a detached base checkout with this file laid over it. **Any entry
  whose `tests[]` lines share an expensive fixture inherits this** — a hook is
  the shape that reads as proof and proves nothing.
- **`channelPaths` is a declared glob list this verb does not report.** The
  spec sentence enumerates the locus, the fence, and the sweep's domain and
  posture pages; `channelPaths` (build's `entryChannelPaths`) is a glob list
  too, and a dead glob there is the same silence. Left out rather than filled
  in — the enumeration reads closed. Plan's call whether it joins.
