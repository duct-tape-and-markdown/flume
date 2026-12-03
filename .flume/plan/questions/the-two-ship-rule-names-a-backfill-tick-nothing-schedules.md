# The two-ship rule names a backfill tick nothing schedules

`spec/harness.md`, *The entry extension*, last paragraph:

> It enters in two ships: one that accepts the field, after which derive
> writes it onto every standing entry from that entry's own ruling (or opens
> the question the ruling's silence calls for), then one that requires it,
> `blockedBy` the first.

`home` ran that rule and the backfill never happened. Not inattention — the
grammar leaves it no slot.

## What the field showed

- `ba1c6f01f` shipped ship 1 (`home` accepted, optional).
- `1f51b60e4` (`chore(flume): ship HOME-FIELD-ACCEPTED-…`) is the engine's own
  ship bookkeeping. It removed ship 1's entry file **and rewrote ship 2's gate
  from `blockedBy` to `open`** in the same commit.
- Ship 2 was therefore pickable the instant ship 1 landed. No plan tick ran
  between the two, so nothing wrote `home` onto the standing queue.
- Build picked ship 2, probed it (`parsePendingQueue` over the real queue with
  `.optional()` dropped refused all four standing entries at path `home`), and
  parked: `4b10df7d2`.

The defect is the sentence's, not derive's. "The derive tick that promotes the
second" names no tick: `blockedBy` promotion is the engine's, mechanical, at
ship. The rule is general — it governs every field the schema comes to
require — so the next one walls the same way.

## Options

**(a) The second ship is `blockedBy` the entries lacking the field, not ship 1.**
Recommended. Promotion then fires exactly when the queue is complete, because
the blockers leaving the queue *is* the queue becoming complete. Expressible in
today's gate grammar with no new kind and no scheduling guarantee; the engine's
mechanical promotion becomes correct instead of premature. This tick applied
that shape to `home` locally (ship 2 now blocks on the two in-flight entries,
the only standing ones without the field) — the sentence is what still needs
the human's edit. Cost: the filing tick has to enumerate the lacking entries,
and an entry filed without the field after that enumeration reverts ship 2 once.

**(b) The second ship is filed `parked`, and a plan tick that has verified the
queue opens it.** Honest about the precondition, but spends `parked` — the
schema's gate for *human* action — on a precondition a plan tick checks, and
leaves the entry resting on a tick's attention again, which is what failed here.

**(c) One ship, backfill in the same commit.** Ruled out: the schema is
`harness/`, which only build writes, and the queue is `.flume/plan/pending/`,
which only plan writes. Two phases, so never one commit.

## What settles it

Which shape the rule should state. (a) needs the paragraph rewritten; (b) needs
it rewritten too, plus a ruling that `parked` covers a non-human precondition.
Either way the sentence naming "the derive tick that promotes the second" goes.
