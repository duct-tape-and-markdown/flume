# The win32 fold at the type rung costs every module that touches fs

An operator record (`2026-12-10-a-namespaced-path-could-be-a-type`) proposes
replacing the source scan that holds win32's total-path rule with a branded
`NamespacedPath`: `namespacedJoin` and the bare `toNamespacedPath` fold return
the brand, and the engine reaches fs through one thin module whose functions
take it. A missed fold then reds at the call site under `tsc` rather than
inside a 963-line reader of source shape.

The record calls itself a proposal, not a defect, and leaves two things open.
Both resolve, and what is left is a cost call this slice will not make for the
operator.

**What the corpus already settles.** `.claude/rules/engineering.md`,
*Narration is the ladder's bottom rung* ranks a type above a pin, so the
direction is not in question — only whether the churn buys enough.

## What was checked this tick

- **The record's unmeasured cost is nil.** `tests/namespacedFsPaths.test.ts`
  is 936ms of the posix lane's 314s run. Lane time is no motivation either
  way. What the scan costs is lines: 963 in the reader plus 731 in the
  tree-wide pin.

- **The record's counts are low.** 149 `namespacedJoin` lines and 47
  `toNamespacedPath` lines across `src/`, `harness/` and `examples/`, not 95
  and 28.

- **The footprint is 33 modules**, every one that imports `node:fs` today —
  24 in `src/`, 7 in `harness/`, 2 in `examples/` — each of which stops
  importing it and imports the wrapper instead.

- **The brand covers more than the record claims.** The scan's hardest leg is
  the one it follows transitively: a fold spent at `realpath`, `mkdtemp` or
  recursive `mkdir` rides back out through the answer, still in win32's
  alphabet. The wrapper's return types carry that for free, and `plainPath`
  becomes the one place a brand is spent.

- **The record's objection stands, and bounds the promotion.** The brand
  binds only calls that go through the wrapper, so a guard — no `node:fs`
  import outside it — stays whatever else lands. The scan's per-symbol
  contract table is what becomes signatures; the guard is what replaces the
  scan's reach.

- **Minting location does not shrink the churn.** Branding at the roots the
  engine resolves rather than at 149 composition sites still needs the
  wrapper for the type to bite, so all 33 modules change either way. There is
  no cheaper shape of this change.

## The fork

Net: −1694 lines of bespoke scan machinery, +a wrapper module and a small
import guard, and the check lands on the rung the posture page names. Against
that: 33 modules of mechanical churn in one span, and an entry whose `files`
collides with nearly every entry standing — `src/pendingLedger.ts`,
`harness/`, `tests/` — so the queue serializes behind it for as long as it is
pickable.

1. **File it**, as one entry, when the queue is thin enough to absorb the
   serialization.
2. **Leave the scan.** It is held at the pin rung with a vacuity pin over it,
   and the blindness it suffered once (the `.js`→`.ts` specifier change) was
   caught and fixed.

**Recommendation: (1), scheduled rather than filed now.** The shape the record
proposes is a simplification, not a complication, and the blindness it answers
is a property of source scans rather than of that one bug. But nothing is
failing today, so the churn is worth taking at a moment the queue chooses
rather than at the next wave — which is the operator's call, not a derivation.
