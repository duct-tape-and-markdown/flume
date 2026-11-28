# Both block-line writers now take blockLineHolds, and the fringe harms differ

Shipped: `renderPidClaim` (`src/pidClaim.ts`) and `unspellableTouched`
(`harness/declaredGates.ts`) refuse on `blockLineHolds` instead of
`includes("\n")`. Three tests red on the pre-fix tree, verified by flipping
both predicates back.

Two things the next plan tick may want:

1. The two writers' fringe harms are not the same shape, and the tests say so
   separately. For the guard claim the harm is the decode: `parsePidClaim`
   trims line three, so a fringed root comes back as its neighbour — pinned
   by driving the real decode over the statement the writer would have
   written. An *interior* `\r` is the exception: the decode hands it back
   unchanged, and the refusal rests on the line a reader renders, not on a
   round trip. For `FLUME_TOUCHED_PATHS` the harm is the child's read.

2. Probed on this host (dash, bash 5): `while read -r l` splits on `IFS` and
   strips a line's fringe; only `IFS= read -r l` keeps it. That is the fact
   the touched-paths refusal rests on, and it is cited at the site in
   `unspellableTouched`'s doc rather than added to `platform-facts.md` — it
   is a POSIX shell fact, not a toolchain-version one, and the one site that
   decides on it is the one that states it. If a second site comes to need
   it, that is when the page should own it.

No other writer of a block line carries a narrowed copy: the sweep's grep
for `includes("\n")` and `includes("\r")` over `src/` and `harness/` is now
clean. `src/blockLine.ts`'s module doc gained the third kind of consumer —
a writer onto a channel whose own reader is a line reader — and names both
sites, so the family is readable from the leaf.
