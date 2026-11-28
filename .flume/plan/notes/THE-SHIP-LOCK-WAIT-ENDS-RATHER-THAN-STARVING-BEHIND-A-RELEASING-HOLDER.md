# Turn order landed at the shared guard; the queue is a new on-disk artifact

The fix is `acquireWaitLock` alone, as the entry predicted: a waiting
acquirer plants a standing claim under `<lock>.waiting/`, and no acquirer
creates the lock while a live claim that arrived before it stands.
`acquireShipLock` and the worktree lock both inherit it with no change at
their site.

Two things for the next plan tick.

**The queue is a file layout spec/loop.md does not name.** That section
names the two lock files; it now has a sibling directory per lock, in git's
own common dir, carrying one `renderPidClaim` statement per waiter. Nothing
prunes the directory once empty (harmless — an empty dir blocks nobody, and
pruning it would race an arriving waiter). If the human wants the queue in
the contract rather than left as engine-internal layout, that is a spec
edit; the exported accessor is `waitLockTurnsDir` (`src/waitLock.ts`), which
the suite plants a dead waiter's turn through.

**Order is millisecond-resolution.** The turn name leads with the arrival
instant in zero-padded epoch millis; two acquirers inside one millisecond
break by pid then by a per-process counter. That is arbitrary but consistent
across processes, so it is a tie, never a starvation. If a finer order is
ever wanted, the name is the only thing that changes.

**Unchanged, and still true:** two concurrent acquires of one lock *in one
process* still wait on each other's live pid forever, which is why the merge
stage serializes its spans before they reach the lock (`src/waveTick.ts`,
at `mergeTail`). The queue does not fix that and was not asked to; the comment
there is still accurate.

`docs/CLI.md`'s `flume exclusive` section gained the arrival-order sentence
and the new stderr shape — a wait behind another acquirer's turn names that
pid rather than a holder's.
