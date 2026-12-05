# Does spec/cli.md's `--json` key list state each key's sentinels, or shrink to the sentinel rule?

Found draining `notes/THE-JSON-OBJECT-NAMES-THE-WITHHELD-READINGS-THE-STATUS-ROWS-STATE.md`,
the note from the tick that shipped the three withheld readings. Needs a
ruling because the fix moves `spec/cli.md`, which no autonomous phase writes.

## What is on disk

`src/statusJson.ts` ships fourteen keys. Three of them read a sentinel the
section's bullets do not name:

- `goalOrder` (`:149`, `GoalOrderJson` at `:89`) — `{served:true}` or
  `{served:false, reason}`. **No bullet names this key at all**; the listing
  at `spec/cli.md:216-242` runs `awake` … `goals`, `flow`.
- `flow` (`FlowJson`, `:99`) — `medianFilingToShipMs` and `longestReadyWaitMs`
  are `number | "withheld" | null`, two opposite facts behind one missing
  number; `failedMergesPerShip` takes no sentinel. The bullet
  (`spec/cli.md:241`) says only "the three flow measures, each `null` where
  the row says not yet measurable".
- `goals[].stoodMs` (`GoalJson`, `:69`) — `number | "withheld" | "not-filed" |
  "unmeasurable"`, never `null`. The `goals` bullet (`:238`) says nothing
  about a standing.

Not a contradiction: the section's own sentinel rule two paragraphs down
(`:244`, "A string where a value is otherwise a number or an object is a
sentinel naming a reading the row reports in words. Each sentinel is part of
the key's contract") admits all four readings generically. So the bullets are
a stale enumeration of a rule that already covers them — but a reader of the
`flow` bullet alone reads `null` as the whole story, and a reader of the
listing alone never learns `goalOrder` exists.

`docs/CLI.md` (the consumer-facing page) already states all three: its sample
carries `goalOrder` and its closing paragraph names every sentinel, including
the `withheld` flow figures and the three standing kinds. The spec is the
surface that lags, not the docs.

## The fork

**A — each bullet names its own sentinels.** Add a `goalOrder` bullet, and
state the sentinels on the `flow` and `goals` bullets, as `pending`'s and
`friction`'s bullets already do ("the count, or the string `"unparsable"`",
"the string `"unreadable"` where the row reports the directory unreadable").
The section is already written this way for every other key that takes one —
A is what consistency entails, and the `:244` paragraph then reads as the rule
behind the enumeration rather than a replacement for it.

Cost: every key that gains a sentinel is a spec edit, and the enumeration is
what went stale here in the first place.

**B — the bullets shrink to the keys, and the sentinel rule carries the
readings.** Drop the per-key sentinel clauses, state the key and its usual
value, and let `:244` own every sentinel plus a pointer to where each reading
is ruled (the row that prints it). Nothing restates, so nothing goes stale.

Cost: a program author reading the contract then has no per-key list of what
a key can return — the union is in the `.d.ts`, which `spec/` may not name by
path, so the page stops being a complete statement of the shape.

## Recommendation

**A.** The bullets are the contract a program reads (the section says so:
"the object's keys are the contract a program reads"), and a contract that
omits a key and two of its readings is under-specified whatever a later
paragraph generalizes. B trades the staleness for an incompleteness the
reader cannot repair from the page, and `docs/CLI.md` already demonstrates
the A shape reads fine at this size.

Either way, the keys are not themselves in question: the suite pins the
fourteen against the real verb (`tests/cli.test.ts:9156-9222`), so the edit
is to the prose alone, and no entry follows from it.
