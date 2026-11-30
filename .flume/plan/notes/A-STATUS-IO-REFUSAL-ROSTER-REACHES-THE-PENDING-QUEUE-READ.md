# The roster was three arms short, not one

`statusVerb` takes seven `EX_IOERR` returns, and the driven roster reached
four of them plus the two bay-discovery arms. The queue read the entry names
was one gap; the other two were the run-end record (`src/cliStatus.ts:145`)
and the verdict history's *own* read behind the flow row (`:381`), which the
spend arm never reaches because it plants a live lock and the spend read
(`:341`) refuses first. The roster is nine arms now, and both 74 surfaces
name all of them.

Two things the entry's plan did not predict:

- **Arming a directory at `<queue>/<tag>.json` cannot work.**
  `readQueueOnDisk` filters by dirent kind before it opens anything, so a
  planted directory is dropped and the read never happens;
  `tests/helpers/denial.ts` already states that limit and
  `tests/denial.test.ts` holds it as a case. The arm denies the queue
  *directory* instead (a plain file where it belongs), which
  `isDirectoryOrAbsentUnder` refuses loudly.
- **The run-end refusal names no leaf.** It goes through
  `readUnderStateRoot` (`src/stateRootAccess.ts`), whose message names the
  state root and the subject phrase, never `run-end.json`. So the drive's
  per-arm non-vacuity anchor became "the path this arm's refusal is owed"
  (`reported`) rather than the denied path — the root for that arm, the
  denied path for the other eight.

`readLooseFilingTimes` (`:395`) is the one status read that withholds its two
flow figures instead of exiting, so it is out of the roster by design, as
its header says.

Attempt 1's work re-landed unchanged; its one defect was the title's
backticks, which the entry lines now drop.

Observed, not filed: nothing reads `docs/CLI.md`'s status 74 clause against
the `--help` row directly — they agree now only because both are read against
the same driven roster. That is the right shape (prose against the program,
never prose against prose), stated here so a later tick does not "fix" it
into a page-to-page pin.
