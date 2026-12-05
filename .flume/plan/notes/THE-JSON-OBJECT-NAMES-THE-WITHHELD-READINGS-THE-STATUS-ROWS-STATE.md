# The object names three withheld readings; spec/cli.md's key list names none of them

Shipped: `goalOrder` (a key of its own, `{served:true} | {served:false,reason}`),
`flow.medianFilingToShipMs`/`longestReadyWaitMs` gaining the `"withheld"`
sentinel apart from `null`, and `goals[].stoodMs` carrying the read's own kind
(`withheld`/`not-filed`/`unmeasurable`), which drops `null` from that key
entirely — four readings, four values.

Two things for the next derive:

1. **spec/cli.md, *`flume status --json` carries the same facts*, under-states
   the keys now.** Its `flow` bullet says "each `null` where the row says not
   yet measurable" and its `goals` bullet says nothing about a standing; no
   bullet names `goalOrder`. The section's own sentinel rule ("a string where
   a value is otherwise a number or an object is a sentinel naming a reading
   the row reports in words") covers all three, so the bullets are a stale
   enumeration of a rule that already admits them rather than a contradiction
   — but a reader of the bullets alone still reads `null` as the whole story.
   Spec is the human's lane: a question or a directed edit, not an entry.

2. **The order fact is named, not refused.** `goalOrder` sits beside `goals`
   rather than wrapping it, so a program that reads `doc.goals`' order without
   looking at `goalOrder` still takes the fallback order for the served one —
   nothing downstream refuses. The loud shape is nesting the standings under
   the order verdict (`{served, reason, standings}`), which that section's
   `goals` bullet ("one object per goal line, in the row's order") forecloses.
   If the refusal is wanted, it is a spec change first.

3. **docs/CLI.md's "every key the object carries" sample is unpinned.** The
   suite pins the key list against the real verb; the page's sample is a
   second statement of it with no arm, so the next added key goes stale there
   silently.
