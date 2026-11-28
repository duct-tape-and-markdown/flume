# What order does a batch own, and does the ship commit's subject state it?

`spec/worktrees.md`, *Batched merges*: "The batch's spans are cherry-picked in
order onto one candidate". `A-BATCHED-MERGE-CASE-ASSERTS-NO-ORDER-TWO-RACING-AGENTS-DECIDE`
(shipped `eecad663`) freed the family's two order-bound cases, and its note
asks what that phrase is owed.

Re-verified: the waiting queue is a FIFO of agent-finish order (`offerAttempt`
pushes as each agent returns, `takeBatch` reads the front with the ship lock
held), so "in order" names a race between siblings. `8022ba04` already read the
phrase as "the batch's own order, never selection's" — true, and after
`eecad663` nothing in the nine-case family rules on an order at all: the sibling
titled "picked in order" asserts the single-candidate half and says "whichever
order the batch picked them in" for the rest.

Two surfaces turn on the answer, and they can take different ones.

**The phrase.**

- **A — it means "one after another onto one candidate", nothing more.** Say
  that in the section, since "in order" reads as an order the engine owes.
  Nothing in `src/` moves; the suite already covers it as titled.
- **B — the engine owns a pick order** (queue order, declaration order). Then
  the batch sorts before picking, and the family gains the case that rules on
  it. Prices a sort against the lock's own definition of a batch — "the spans
  that have finished and are waiting on the ship lock" — which is arrival by
  construction.

**The commit subject.** A batch's ledger commit renders
`chore(flume): ship ${shippedTags.join(", ")}` and hands the chain the same
sequence through `ctx.commitMessage`, so a durable surface — and any chain's
override of it — carries the race's outcome: two reruns of one batch can spell
one commit's tag list two ways.

- **A' — unstated and unpinned**, as today.
- **B' — the renderer sorts its tags.** Independent of the pick order: the
  spans still land in arrival order, only the spelling is stable.

**Recommendation: A with B'.** The engine owes no pick order — a batch is
defined by who finished, and sorting the picks would make the definition and
the behavior disagree — but a tag sequence a reader diffs should not be a
race's output, and stabilizing the rendering touches no merge mechanics. Under
A alone the subject stays nondeterministic on purpose, which is a fine answer
if it is the stated one.

Source: plan-inbox drain of `.flume/plan/notes/A-BATCHED-MERGE-CASE-ASSERTS-NO-ORDER-TWO-RACING-AGENTS-DECIDE.md`.
