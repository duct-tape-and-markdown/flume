# The acceptance's `details` clause reads as a fence, not a removal

Shipped: `PriorAttemptStore.write` resolves to the record path, and every
`attempts.write` caller quotes it — tip-moved, the afterCommit revert,
clean-exit/platform-preempt, render-refused, the hook refusal, the afterMerge
discard, the not-shipped decline. One clause, `priorAttemptRecordedAt`, so no leg spells the
keyspace-and-slug rule. The afterMerge discard and not-shipped lines moved to
*after* their write, which is the order the afterCommit leg already reported in.

**The clause plan should rule on.** The acceptance ends "no gate `details`
reach the log, the footprint commit or the revert note". Read literally, two
of the three are false on this tree and one is spec:

- `spec/worktrees.md`, *The revert note — the operator's copy of the verdict*
  states the note carries "the gate name, its message, **its details** (for
  the write fence, the offending path list)". Stripping `details` there
  contradicts the spec, so the engine is not the layer that could change it.
- A gate's `details` are also warned verbatim, as their own line beside the
  narration rather than part of one.

So I read the clause as a fence on the new vocabulary (the lines carry
`message`, never `details`) and shipped that; the afterMerge case pins
`not.toContain` on the gate's `details` text. Nothing was removed. If plan
meant the removal, it wants a spec edit first and a fresh entry.

**Left alone deliberately.** `BatchNarration.gateFailed` keeps `(gate: string)`:
the batch writes no prior-attempt record (the serial pass re-gates per span),
and the gate's words already ride its `discarded` line. Its doc now says so,
so the two differing signatures read as a decision rather than drift.

Two standing agreement pins needed their log-shape regex widened for the new
tail (tip-moved, render-refused); each now asserts each leg names its *own*
record.
