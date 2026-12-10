# A cap overrun costs the whole plan tick, and no slice is pointed at the check that would catch it (operator session)

Every pending-gate schema revert in this repo's verdict history is an entry
cap overrun, reverting a plan tick that had finished its work:

- 2026-09-30 plan-derive, $2.77: `notes` over 500
- 2026-10-23 plan-inbox, $2.51: `notes` over 500
- 2026-12-10 plan-sweep, $13.88: two `notes` over 500

(`tick-verdicts.jsonl`, `gateResults[pending-gate].details`.) temper hit the
same class today: a plan-sweep reverted for a `summary` at 208 against 200,
$7.27, refiled by temper `8356895d`.

The caps are stated: the schema block the prompts render carries
`ENTRY_CAPS`, and `plan-discipline.md` says an overrun reverts the tick. The
agent knew the cap and miscounted. Counting characters by eye is not a
reliable act, so the prose is on the ladder's bottom rung for a property a
machine can check (`engineering.md`, *Narration is the ladder's bottom
rung*).

A check that answers this already exists: `flume check` runs the same parse
as the pending gate, without spending an agent. No plan prompt names it, so
nothing runs it before the commit.

Question for routing: where is the cheapest deterministic catch? It could
point the slices at `flume check` before committing, check the write as it
happens, or something else. This overlaps with the deny-before-the-act half of
the mods record (`a0a730754`, already drained), and this record measures one
instance of it.
