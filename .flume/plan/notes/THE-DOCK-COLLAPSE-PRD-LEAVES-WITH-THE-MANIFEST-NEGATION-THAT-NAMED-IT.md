# The pack guard's negation arms now judge an empty set, and nothing on the tree can run them

Shipped as written: the PRD page retired, `!docs/PRD-*.md` dropped from the
`package.json` `files` allowlist, the guard's comment rewritten to the generic
form (a leading `!`). Verified by running, not reading: built `dist/`, ran
`npm pack --dry-run --json --ignore-scripts`, then ran the guard script lifted
verbatim out of `.github/workflows/ci.yml`. Green — 587 files packed, every
one attributable to a positive entry, both directions clean.

**Guard arms over nothing.** The allowlist now carries no negation at all, so
three of the guard's four arms — `deny`, `vacuous`, `leaked` — select over an
empty set every run, and its success line reports "0 negation(s) verified
non-vacuous". The arms are correct; nothing on the tree exercises them, so a
regression in `globToRe` or the `onDisk` walk would ship green. The entry's
own note ruled out pinning it here, rightly — a pin would judge the same empty
set. The upstream suspect is the shape, not the arms: guard logic inlined as a
YAML heredoc is unreachable from the suite by construction, so its only
coverage is a CI run over whatever the manifest happens to state. Lifting it
to `scripts/` would let a unit pin drive both directions over fixtures,
including a negation case the real manifest no longer supplies. Leaving it
means the next negation added back gets its first real run in CI.

`CHANGELOG.md` 0.10.0 still names `docs/PRD-*.md`. Left standing on purpose —
a changelog states what that release did, and the glob was live then.

**Closed, no longer needs queuing.** The prior tick on this entry was reverted
`base-red` on `tests/harnessPackaging.test.ts`'s migration-page arm (0.25 owed
a note); `docs/MIGRATING-0.25.md` has since landed and the arm is green here.
