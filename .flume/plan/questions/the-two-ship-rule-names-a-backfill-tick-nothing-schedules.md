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

## Second ask: ship 1 is contract-touching, and the rule does not say so

The field's rollout cost the loop two finished spans, and the same paragraph
is why. Routed here rather than beside this file because both asks are one
edit to one paragraph, and an answer to either changes the sentence the other
is written against.

### What happened

From the inbox record drained into this file (loop supervisor pid 2614996,
2026-12-03), re-verified against `.flume/tick-verdicts.jsonl` and `git log`:

- A build fanout tick started 02:28:52Z, holding the chain — and so the entry
  schema — as it read at that tip.
- 02:47:52Z: that wave shipped ship 1 (`ba1c6f01f`, `home` accepted,
  optional).
- A plan-inbox tick, loading the new code, ran the rule's backfill and wrote
  `home` onto the standing entries (`07c11f7be`, `e94aa5156`).
- 03:07:03Z: the still-running wave's pending-ledger rewrite read that queue
  with the schema it had started on and refused it — verdict summary "build
  shipped FLUME-LOG-…, HOME-FIELD-ACCEPTED-… — pending-ledger rewrite
  refused (… `Unrecognized key: "home"`)" on all three standing entries. The
  tick exited 69.
- The two spans that had finished building at 03:01Z —
  `SCRIPT-RUNNER-REPORTS-A-FAILED-NAMED-CHECK-AS-A-RUN-FAILURE` and
  `UNNAMED-REFUSAL-SAYS-WHAT-THE-RUN-REPORTED` — never shipped. The next
  build tick picked them up again.

Loud, and nothing landed wrong. The cost was two agent spans, and every
later span in such a wave pays the same.

### The rule mandates the collision

`spec/loop.md`, *A run finishes on the contract it started with* already
covers the shape: the queue is a path two children read and write as one —
plan writes it, build's ledger rewrite reads it and writes it back — so its
schema is a contract of exactly the kind that section names beside the entry
claims and the branch grammar. A ship that widens that schema is
contract-touching, and the mechanism is already built: `contractTouching`
plus build's ship consult writing the stop flag as the span ships
(`spec/harness.md`, *The default `handoff`*).

What is new is that ship 1 is **not a judgment call**. The two-ship rule
requires a producer to write the new key as soon as ship 1 lands, so every
ship 1 a wave outlives collides — by construction, not by luck. The mark
belongs to the rule that orders the two ships, not to the filing tick's
reading of the day.

The direction is asymmetric: ship 2 narrows (optional → required), and a
reader holding the pre-ship schema still parses a queue where every entry
carries the field. Only the widening ship needs the stop.

### Why the filing tick left it unmarked

The paragraph argues the staging's safety from the strict read — "A field the
schema comes to require never invalidates the queue standing when it lands,
since the strict read refuses a key the schema does not yet declare and build
cannot write the queue" — and ship 1's own commit body restates it. The claim
holds for every reader that loads the schema at or after the ship; it says
nothing about a reader that loaded before, which was the only reader there
was. The rule orders the *commits* and never bounds *when a reader's schema
is older than the queue*. And `contractTouching`'s hint names the entry
claims, the locks and the branch grammar — not the queue's own schema — so
nothing the filing tick read pointed at the mark.

### Options

**A — the rule requires the mark.** The paragraph says the accepting ship
carries `contractTouching`, because the backfill it mandates is a write a
resident wave's schema refuses. Costs one stop-and-relaunch per new field,
at the ship, which is what the mark is for; the wave stops before the
backfill rather than after two spans are built. The safety sentence gains
the reader it is missing (readers loading at or after the ship) instead of
reading as unconditional.

**B — the wave re-reads the chain after a contract-touching ship.** Refused
by the section it would live in: a tick resolves its chain once and "a run
finishes on the contract it started with", so a mid-run re-read is the
absorption that rule forbids. `spec/loop.md` also states the condition for
the engine owning this at all — "a second livelock despite the documented
rule" — and this was not that: the rule was never applied, because nothing
said it applied here.

**C — the ledger rewrite tolerates keys its schema does not know.** Worse
than the wall. An entry the wave rewrites (a drained `blockedBy`, a merged
footprint) is re-serialized from the parsed shape, so a lax parse would
write the queue back with the producer's new field silently stripped
(`.claude/rules/engineering.md`, *Loud or nothing*). The strict read is also
what makes a typo'd field loud at all.

### Recommendation: A, and it rides on the first ask's answer

Both asks rewrite this paragraph, and A holds under every option the first
ask offers: option (a) still has a plan tick write the field onto the
standing entries — that write *is* the enumeration it asks for — and option
(b) likewise. So the backfill write stays the thing a resident wave refuses
whichever way promotion goes, and the mark is orthogonal to which tick opens
ship 2.

Once ruled, one entry follows inside build's fence: `contractTouching`'s hint
names the queue's own schema among the paths two children share, so the next
filing tick reads the rule where it reads every other class of it. That
entry is unfileable until the paragraph stops arguing the opposite — a hint
that contradicts *The entry extension* is a contradiction build would ship,
not a fix.
