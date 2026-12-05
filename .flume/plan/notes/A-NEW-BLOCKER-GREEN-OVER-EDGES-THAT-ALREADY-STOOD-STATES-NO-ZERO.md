# The added-none green states the zero, and the revert that preceded it

Shipped as derived: the new-blocker gate's green with an empty added set now
states `judged-set-empty`, and the one-deriver gate's unread-cursor green over
a locus-narrowed-empty set gained the `verdict` assertion it was missing.

Two observations for the next tick.

**The precedence in the new arm is unreachable by construction.** An empty
added set implies the base was read whole: when `base.unreadable` is non-empty
the standing set is empty, so `added` is every edge the queue states, and the
arm is only reached with `edges.length > 0`. So `added.length === 0` already
implies `baseUnread === ""`, and the `BASE_UNREADABLE` leg of the new ternary
can only be taken with a non-empty added set. The site says so in prose rather
than in a type; nothing mechanical holds it. A dead-plumbing read of the
ternary would be wrong to flatten it, though — the ordering is what keeps the
zero from being overwritten if either side of that implication ever moves.

**This entry's first attempt (9729ac2f8) was reverted at `afterMerge` for a
red that was not its own**: `tests/Dispatcher.test.ts`'s ledger-probe race,
fixed since at 5aca2d2c0. This tick re-applied that diff to `harness/gates.ts`
and `tests/harnessGates.test.ts` unchanged — both files were untouched between
the revert and this tick's base — confirmed the judged line reds on
`HEAD:harness/gates.ts` and greens with the change, and ran the full suite (88
files, 2894 passed). No part of the reverted change needed a different
approach; the cost was one wave's worth of a sibling's flake reverting a
stranger's green commit. If that shape recurs, the finding is against the
dispatcher's revert scope, not against either entry.
