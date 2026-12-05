# The release lane now judges, and the two lanes still restate their setup

Shipped: release.yml runs `pnpm typecheck` and `pnpm test` ahead of the
registry probe and `Publish`, and tests/bin.test.ts holds the order — the
judging commands are resolved against the ci.yml lane that runs on the same
`runs-on` as the publish job (found through `declaration.ci`, so no job name
is spelled twice) and against package.json's scripts.

Two choices worth a plan read:

1. The judgment is unconditional, ahead of the `already published?` probe. A
   re-push over a published version now pays the full suite for a run that
   skips the publish. Deliberate: a red tree should red the cut whatever this
   run would have done, and gating judgment on the probe makes the only
   check in front of the irreversible step conditional on registry state.

2. `pnpm build` is still not a release-lane step. `prepublishOnly` runs it
   inside `npm publish`, which aborts before upload if it fails, so the build
   is judged — but by a different mechanism than the other two, and only the
   posix lane proves `pnpm build` on its own.

Observation for the sweep/inbox, not shipped here: release.yml and ci.yml's
`ci` job now restate the same four setup steps (checkout, pnpm/action-setup,
setup-node@22 with pnpm cache, `pnpm install --frozen-lockfile`) plus the
same typecheck/test pair. That is a copied sequence with no shared home — a
composite action under `.github/actions/` or a reusable workflow is the
mechanism (`engineering.md`, *The fix lands at the mechanism*). I left it
alone: the entry scoped me to the judgment, and the extraction touches the
windows lane too.

Also: the doc block over the release cases in tests/bin.test.ts said "Both
cases below" and counted two failure modes. A third case made the count
stale, so I rewrote the block without a count.
