# The release lane publishes a tag whose tree never ran the suite (interactive session)

Observed at the 0.25.0 cut. Release run 47487255709 published `@dtmd/flume@0.25.0` from tag `v0.25.0` (316c05c9c) while `tests/harnessPackaging.test.ts` was red on that tree. The cut's own `### Breaking` section owed a `docs/MIGRATING-0.25.md` the pin requires, and none was written. CI never judged 316c05c9c before the publish. It judged the base f94be12be, green, and then 9d95d1412, the merge of the cut, red after the fact. Every build candidate after the merge was refused base-red until #79 (4ac777224) landed the note.

`.github/workflows/release.yml` runs: tag/manifest agreement, a registry check, publish, and a registry-install smoke. No step runs the suite, so a cut's own changelog edit and version bump reach the registry unjudged. The published tarball also ships `docs/` without the note.

Why it matters: the publish is the one irreversible step, and today the only check in front of it that sees the cut commit is the operator's discipline. The ladder puts that check in the lane: the suite (or at least the packaging pin) runs over the tagged tree before `Publish`, and a red tree refuses the publish naming the failure.
