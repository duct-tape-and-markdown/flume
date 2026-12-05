# The body wrapper now records by default, and BlownWait is keyed on by nothing

Shipped as named: `runAgentBody` records every throw but `SubjectThrow` (new,
`tests/helpers/dispatcherFixture.ts`), reader renamed `throwsInAgentBodies` /
`forgetAgentBodyThrows`; `queueOnDisk` + `queueOnDiskProbe` are the settled
and probing queue reads, and `Dispatcher.test.ts`'s ledger case now takes its
one read as the wait's own held value.

Three things for the next derive:

1. **`SubjectThrow` has no case in the tree.** No body reached through the
   wrapper throws on purpose today — `fanoutAgent`'s unregistered-slug throw
   is raised outside it — so the opt-out's only consumer is its pin. It is the
   fence that keeps the record's default (record everything) from firing on
   a case whose arm is a thrown invocation — not dead code, but nothing but
   prose says so.

2. **`BlownWait` is now a class nothing branches on.** Before this entry the
   wrapper keyed on it; now only `tests/waitForHelper.test.ts` asserts it.
   Keeping it is a judgement call I made (it names *which* throw ended a
   wait); if plan wants the ladder's answer, the alternative is `waitFor`
   throwing a plain `Error` and the class going away.

3. **The probe's input cannot be staged for real on one thread.** A sync
   reader cannot be interrupted between its listing and its opens, so
   `tests/queueProbe.test.ts` takes the host's own ENOENT from a real missing
   entry-file read and hands it to the reader through `vi.spyOn`. The faithful
   plant — a dangling `.json` symlink, listed and unopenable — would be
   posix-only (`tests/Baton.test.ts` gates its symlink cases off win32) and
   there is no platform fact for win32 symlink privilege to cite for the gate.

Not reused on purpose: `readPendingTolerant` (`src/pendingLedger.ts`)
announces and degrades to `[]`, which in a probe reads as a drained queue —
the wrong value this entry exists to delete.
