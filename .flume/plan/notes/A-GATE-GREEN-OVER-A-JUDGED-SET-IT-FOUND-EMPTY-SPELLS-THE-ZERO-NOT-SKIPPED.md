# The zero's home, and the one consumer gate still spelling it as a skip

Shipped: the five arms in `harness/gates.ts` (per, goal-rank, new-blocker,
one-deriver added-none, one-deriver locus-narrowed) and the judge gate's
empty-entry arm now state `"judged-set-empty"` in `verdict` and carry no
`skipped`. The subject-absent arms (relocated root, records, slice-state,
rails) and the one-deriver's unread-cursor arm keep theirs, as the entry's
note cut it.

One value, one home: `harness/gateVerdict.ts`, a new module both gate modules
import. `BASE_UNREADABLE` could stay in `gates.ts` because its gates all live
there; this zero spans two modules, and exporting it out of the 1900-line
assembly for a sibling to import reads backwards. If a third shared
discriminant appears, that module is where it goes.

Precedence, where both hold: the zero takes the field over `BASE_UNREADABLE`
(one-deriver, both greens), and the base's message still rides along.

**Candidate finding, outside this entry's home.** The example chain's
`declared-files` gate has the same shape: `examples/cascade-chain.ts` returns
`skipped: "an entry whose own files declaration and its steps' are both empty
contradicts nothing"` over a declaration it read and found empty. A consumer's
gate owns its own vocabulary, so this entry (home: the package) left it — but
`examples/` is the surface a chain author copies from, so it teaches the
reading the spec section now refuses. Worth an entry against the example.

Teaching surfaces I did touch, since both stated the old behavior as current:
`docs/CHAIN-AUTHORING.md`'s `skipped` bullet now draws the ran-over-empty cut
and names the package's spelling, and `docs/MIGRATING-0.16.md`'s per-gate
paragraph said the drained queue returns "green marked skipped", which was
false the moment this landed.
