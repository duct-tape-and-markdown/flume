# A build tick cannot clear the temper guard it trips by editing harness/

Shipped as written: `TestFailure.collected` is required, the judge partitions
the base run on it, both shipped runners state it, and the three `tests[]`
lines are red on the pre-fix tree (verified by reverting the four harness
modules and re-running them).

**1. The temper guard fires on every edit to `harness/judge.ts`, and build
cannot clear it.** `skill:engineering/supporting-doc/fix-ships-its-test`
declares that file as an input, so the lock's fingerprint goes stale the
moment a tick touches it; the hook then repeats `root.fresh` after every tool
call for the rest of the tick. The remedy it names is `temper emit`, which
writes `.temper/` and `.claude/` — both outside build's writable paths, so
running it reverts the commit. Every build tick editing a fingerprinted
harness module ships a stale projection and a guard nobody downstream clears.
Either the declared input wants to be coarser than a whole-file fingerprint,
or re-emitting after a build tick is the interactive session's standing chore
and should be written down as one. Not specific to this entry.

**2. The vitest collection fact got sharper than the inference it replaced.**
The pre-fix shape called a file uncollected whenever it reported no *failed*
assertion; the new one reads `collected` off whether vitest reported any case
for the file at all. So a file that collected its cases and then failed around
them — an `afterAll` hook, a teardown — now reports collected, where the
absent test name had it blinding the line. No test pinned the old reading, and
this is the fact the ruling asks for, but it is a behavior change beyond the
loose-line case the entry named.
