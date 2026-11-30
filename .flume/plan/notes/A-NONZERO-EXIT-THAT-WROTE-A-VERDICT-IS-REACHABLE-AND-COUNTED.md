# The 74 producer is reachable, and `flume tick`'s own ordering is why

The entry's reading held on the tree. `writeTickVerdict` (`src/tickVerdict.ts`)
writes the per-phase record, then reads the history to append to it: a history
present and unreadable throws `VerdictHistoryUnreadableError` after the record
has already landed, and `src/cliTick.ts` maps that to `EX_IOERR`. So the
supervisor's `readTickVerdict` answers, `exitFailures` stays empty, and the
non-zero-exit leg is the only thing counting that tick.

Two things plan may want to read further:

1. The leg's counterpart in the CLI is untested at the process boundary. The
   74-with-a-verdict shape now has a supervisor case, but nothing drives
   `flume tick` through a denied verdict history to prove the exit code and
   the record's landing in one run — the two halves of the producer are
   pinned on opposite sides of the child boundary, by this case and by the
   `VerdictHistoryUnreadableError` cases respectively. Whether that seam
   wants an agreement case (`engineering.md`, *A seam gate reads what the
   real writer wrote*) is plan's call; it is the only gap I found.

2. `SuperviseResult` reports no per-stage failure counts, so a case wanting
   to prove "this tick named no failure at any stage" reads the verdict it
   planted rather than anything the supervisor hands back. The new case
   builds a `Record<FailureStage, …>` over the planted record for that, which
   is a second spelling of the engine's own `stageLists` fold living in the
   suite. Small today; if a third case needs it, the fold wants a home, or
   the result wants the counts (`engineering.md`, *A fact the engine holds is
   reported, never rediscovered*).

The non-zero-exit leg's comment no longer claims unreachability; it names the
74 producer and points at `spec/loop.md`, *Exit codes — the run never lies to
CI*, which already counted this child.
