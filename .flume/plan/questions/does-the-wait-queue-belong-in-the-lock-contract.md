# Does the wait queue — and its arrival order — belong in the lock contract?

`22e751ed` gave both common-dir locks a turn queue: an acquirer that has to
wait plants a pid-and-instant claim under `<lock>.waiting/`, and no acquirer
creates the lock while a live claim that arrived before it stands. Two things
the shipped behavior has that `spec/loop.md`, *The ship lock and the worktree
lock — sibling ticks take turns at git* does not.

**1. The ordering.** The section still says only that a tick finding the lock
held by a live pid "**waits**, polling". `docs/CLI.md`'s `flume exclusive`
section already states the new promise — "Turns go in arrival order rather
than by who happens to poll first" — so the consumer page is ahead of the
contract, and the two cannot be held against each other
(`engineering.md`, *Narration is the ladder's bottom rung*: a `docs/` page is
pinnable against the interface it describes, never against another page).
An ordering is nameable in the spec (`spec-writing.md`, *A claim names
behavior, never location*).

**2. The queue's layout.** `<lock>.waiting/` is a sibling directory per lock
in git's own common dir. The section names `ship.lock` and `worktrees.lock`
by path already, and engine-owned layout on disk is contract by the same
rule — "Where state lives is contract; a chain reads it." Its closing
sentence is also now narrower than the truth: both locks are "engine-created,
engine-consumed, and engine-released", but a *turn* is planted by the waiter
and withdrawn by it, and nothing prunes the empty directory (harmless —
pruning it would race an arriving waiter).

**Recommendation: name both, in that section.** It is where the lock paths
and the wait's shape already live, and the ordering is the half an operator
reasons about (`flume exclusive` lands at the merge in flight rather than at
the end of the run). What stays out: the turn filename's form — the
zero-padded epoch-millis stamp, then pid, then a per-process counter. That is
the resolution of a tie, not an order, and the form is layout. The nameable
part is "ties broken consistently across processes, never by starvation".

**The alternative** is to rule the queue engine-internal and leave the
section as it stands, on the ground that no chain reads `<git-common-dir>/
flume/` and the ordering is a quality-of-service property rather than a
promise. Against it: the section already names both lock files for exactly
the operator who sees them on disk, and `docs/CLI.md` has already made the
ordering a promise to that operator.

Unchanged and still true either way: two concurrent acquires of one lock *in
one process* still wait on each other's live pid forever, which is why the
merge stage serializes its spans before they reach the lock. The queue does
not fix that and was not asked to.
