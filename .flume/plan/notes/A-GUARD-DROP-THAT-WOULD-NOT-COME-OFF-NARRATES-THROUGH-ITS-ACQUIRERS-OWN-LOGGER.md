# The stake takes an options bag, not a third positional

**Shape taken, against the entry's note.** The entry predicted a third
positional optional (`stakePidClaim(path, stateRoot?, log?)`). Two of the
three acquirers state no root — the loop lock and the entry claim are both
keyed by a root already picked — so that shape puts `undefined` in the
majority of call sites. The sibling acquire in the same guard family already
answers this: `acquireWaitLock` (`src/waitLock.ts`) takes an inline options
bag with `log` as a named field. So `stakePidClaim(path, { stateRoot?, log? })`
is the family's idiom rather than a substitution, and no site spells a hole.
`acquireTipClaim` and `EntryClaimStore.stake` keep positional `log?` — one
value each, no hole possible. The default stays in one home:
`atMostOnceDrop`'s `log: Logger = consoleLogger`, reached by passing
`undefined` through.

**Pre-fix red, for the record.** `tests/git.test.ts`'s case reds on the
routing itself (0 warnings on the acquirer's log). `tests/pidClaim.test.ts`'s
reds as a `TypeError` out of `renderPidClaim`, because the bag lands in the
pre-fix `stateRoot` slot. Red either way, but the pidClaim one is not the
behavioral red the title claims.

**Debt observed, not filed.** The suite now spells one recording-`Logger` sink
four ways: `recordingLogger` (`tests/cliLog.test.ts`), `collectingLogger`
(`tests/worktrees.test.ts`), `recordingWarnings` (`tests/pidClaim.test.ts`,
lifted to module scope here so both of that file's suites reach one), and
inline literals (`tests/loopSupervisor.test.ts`, and the new case in
`tests/git.test.ts`). `engineering.md`, *A module is one job* reads a helper
spelled in three modules as having one missing home — `tests/helpers/` is
where it would go. Behavior-free, so debt until it recurs; I left it rather
than widen this entry across four test files.
