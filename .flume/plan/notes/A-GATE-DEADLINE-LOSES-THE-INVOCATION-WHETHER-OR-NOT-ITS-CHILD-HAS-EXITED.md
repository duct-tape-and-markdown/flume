# The gate deadline now bounds the invocation; three follow-ons

Shipped as the ruling's option 1 (spec commit c539b1bb): the arming outlives
its child, only `disarm` drops it, and the refusal fires at the deadline
instead of riding the signalled child's `exit`. The case pinning the opposite
order is gone; `tests/builtinGates.test.ts` carries the replacement pair.

**Consumer-visible semantics changed, and no migration note holds it yet.**
Because each spawn arms the deadline afresh and nothing drops an arming before
the gate rules, a gate running several children in sequence is bounded from
its *first* spawn — the knob is a bound on the gate, not a ceiling per child.
`src/Phase.ts`, `docs/CHAIN-AUTHORING.md` and `harness/chain.ts` say so now.
`docs/MIGRATING-0.23.md` §8 still reads "a ceiling per child, never a budget
for the gate's total": left standing, because each note in that series is
scoped to one upgrade ("covers 0.22.x → 0.23.0 and nothing earlier") and that
sentence was true of 0.23. The next release's note is where this belongs, and
nothing on disk queues it.

**Debt the spec accepts, restated for the queue:** a gate spawning two
children concurrently leaves the sibling live on breach — `disarm` drops its
timer and only the firing arming's child is signalled. Unreachable today; no
gate in this repo spawns concurrently.

**The new breach case reds on the base tree by a bounded wait**, not an
assertion: on the pre-fix tree no refusal ever arrives, so the case leans on
`waitFor` (10s ceiling, named refusal) rather than the file's 120s runner
budget. A judge's base run pays that 10s.

Noticed in passing, not touched: the first paragraph of
`src/gateDeadline.ts`'s header has a dangling sentence — "A gate's declared
command is (`shellGate`, `src/builtinGates.ts`), and so is every git
invocation…" — a phrase looks dropped. Pre-existing, unrelated to this entry.
