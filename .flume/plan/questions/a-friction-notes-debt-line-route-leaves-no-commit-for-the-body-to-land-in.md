# A friction note's debt-line route leaves no commit for the body to land in

Raised by this slice while draining the one friction note on disk
(`2026-12-10T23-35-28-288Z--plan-inbox--reverted.md`), whose own finding was
below the filing bar and therefore routed to a debt line — the route this
question is about.

## The composition

Three sentences, each true, that compose into a silent drop.

1. **The friction channel is drained by `rm`, never by a commit.** It is a
   declared findings source the inbox slice routes record-by-record
   (`spec/harness.md`, *Declared findings sources*), read from the shared
   state root because the channel is gitignored by machinery. From a phase
   worktree it is worse than ignored: `git check-ignore` reports the path as
   *outside the repository* — the worktree's root is
   `.flume/worktrees/<phase>` and the channel sits above it — so no commit a
   tick can make is able to carry the removal.
2. **An accepted-debt line's only artifact is the plan commit body.** That is
   the whole of that route (`harness/prompts/plan-discipline.md`, *The filing
   bar is correctness-adjacency*; the count in *A family noted three times
   files once* is read off `git log` over plan commit bodies).
3. **The engine discards a commit whose span is empty.** `clean-exit` covers
   "a span whose diff against its base is empty, which dies with the worktree
   and never reaches the merge stage" (`spec/loop.md`, *The no-commit
   taxonomy*). What survives is the mode and the tail of the agent's final
   message — not the commit body.

So a drain tick whose records are all friction notes, each below the bar,
deletes every one of them from the shared disk and loses its body with the
worktree. The debt lines never reach `git log`, so the family count that
reads them never sees the noting; the byte-cap report, the lane report and
the build-record reconciliation go with them; and the tick is recorded
`clean-exit` — the engine's word for an agent that produced nothing usable —
over a disk that tick changed.

**Every other record queue is immune.** An inbox record and a build note
leave by `git rm`, so a tick that routes one to a debt line still has a
non-empty span. The friction channel is the only queue whose drain writes no
tracked path, and it is the only one the loop fills by itself.

This tick escapes the hole only because this file is a tracked change. That
is today's accident, not a mechanism.

## The fork

1. **Stamp the channel in the inbox slice's plan state**, beside
   `drainedRuns` — the same shape for the same reason, a findings source the
   tree does not hold. Every friction drain then writes a tracked path by
   construction. *Cost:* a second copy of an absence the disk already states
   (`engineering.md`, *Derived state is computed, never restated beside its
   source*), and a field no predicate reads (*An export earns its consumer*).
   It earns a reader in one variant: stamp the newest note drained — the
   names are timestamped — and let the friction liveness leg ask whether the
   channel holds anything newer, at which point the note need not be removed
   at all and the channel stays the loop's own log for `flume friction`. That
   variant trades the hole for an unpruned directory.
2. **Hold the removal until the tick has a tracked change.** No new
   mechanism: a drain with nothing else to write leaves the note on disk, and
   the first drain that files anything lands the debt line with it. *Cost:* a
   run whose drain never writes anything re-wakes on the same note forever —
   exactly the shape *The phases* refuses ("a tick that runs and files
   nothing").
3. **Let the engine own the removal**, told what the tick routed through a
   `TickResult` field rather than inferring it. *Cost:* new engine surface
   with one consumer, and it does not fix this — the engine still has nothing
   to commit, so the tick stays `clean-exit` and the body is still lost.
4. **Preserve the dead span's commit message in the `clean-exit` record.**
   The engine already records the final message tail from the same place, and
   the body is a fact it holds and throws away (`engineering.md`, *A fact the
   engine holds is reported, never rediscovered*). *Cost:* the prose
   survives where nothing reads it — the family count reads `git log`, which
   still misses the noting.

**Recommendation: (1), plain, without the liveness variant.** It is the only
option that makes the hazard unreachable rather than narrower, the precedent
is already in the same file for the same class of source, and the removal
stays the drain's where the routing is. Its honest weakness is a field with
no reader; if that is the blocker, (1)'s variant answers it at the price of a
channel nothing prunes, and that is the trade worth ranking. (4) is worth
taking on its own merits whichever of these wins — a discarded body is a fact
the engine holds — but it is not a fix for this.

Not filed as an entry: the four options each fight a declared property, which
is a signal that the decision is upstream of the code
(`.claude/rules/collaboration.md`, *Complexity is a signal, not a challenge*).
