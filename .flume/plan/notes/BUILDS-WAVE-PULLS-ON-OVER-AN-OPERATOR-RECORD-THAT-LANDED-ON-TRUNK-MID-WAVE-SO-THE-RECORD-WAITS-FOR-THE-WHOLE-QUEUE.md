# Build's refill policy keys on the inbox record glob, not a prefix

Shipped: `drainFirstRefill` (`harness/refill.ts`), declared on the build
phase the factory constructs while the inbox slice is enabled.

**One divergence from the entry's note.** The note called for a `startsWith`
over one composed prefix. The predicate matches the inbox's own record glob
instead (`inboxGlob`, `harness/layout.ts`, composed through the same
`recordGlob` join `recordGlobs` uses). A prefix reads two paths as an
operator's record that no drain can route: a `.gitkeep` holding the
directory in a tree, and a file under an `inbox-archive` sibling — so a wave
would close its refills for a record the inbox window reports empty and the
handoff never holds build back for, with nothing to lift it. The glob keeps
the refill read and the wake's hold-back keyed on the same set, which is the
agreement that matters. Covered by *the package's build phase goes on
pulling over an inbox path that is no record*.

**The state root arrives on the consult.** `RefillContext.stateRootRel` is
read rather than the factory's own offset closed over — the field's stated
purpose (`da9317d41`: "a chain naming a path under its own root composes it
from the engine's value"), and this is its first consumer. Absent means a
relocated root, where the inbox is a path no commit holds, so the predicate
throws and the engine closes the wave's refills on the throw.

**Collision with the sibling.** THE-WAVE-HOLD-BACK-BEHIND-THE-DRAIN-... needs
the same fact this tick added — whether the inbox slice is enabled — and its
entry puts the fix at the same composer in `harness/chain.ts`. The read is
there now as `inboxEnabled`, off the window list; that tick should take it
rather than add a second one, and if the two land in one wave expect a
cherry-pick conflict in that region.
