# A failure line that writes a prior-attempt record names it (gh#21, operator report)

**Observed.** Two chains on 0.23.0 (2026-10-28, 2026-11-25): the `afterMerge gate '<name>' failed` lines name the gate and the tag only. The failing gate's `message` and `details` were on the `gate-revert` record under `prior-attempts/`. Neither operator found that record from the log or the footprint commit, and one reverse-engineered a cause from the entry JSON. The afterCommit revert line already carries the gate's `message` (`src/tickAttempt.ts`). The afterMerge discard narration carries neither the message nor the record (`gateFailed` on `SpanNarration`, `src/mergeSpan.ts`, spelled in `src/waveMerge.ts` and `src/singletonTick.ts`).

**Ruling (operator-approved, amended on the 2026-11-25 report).** Every log line narrating a failure that writes a prior-attempt record names the record it wrote. The afterMerge discard line also carries the failing gate's `message`, as the afterCommit revert line does, so both use one vocabulary. Build confirms the site set from the record writers, not from a grep over log strings. The printed path comes from the writer that wrote the record. The test drives that writer and asserts that the printed path is the file it wrote (`engineering.md`, *A seam gate reads what the real writer wrote*). No `details` are copied into the log, the footprint commit or the revert note.

**Declined, for the drain commit body.** Partial verdicts mid-wave: the verdict is the tick's one record. The unmeasured gaps (exit status unreported, the 8 KiB bound, a gate returning no `details`) stay unfiled until a drift is measured.

**per** `engineering.md`, *A fact the engine holds is reported, never rediscovered*.
