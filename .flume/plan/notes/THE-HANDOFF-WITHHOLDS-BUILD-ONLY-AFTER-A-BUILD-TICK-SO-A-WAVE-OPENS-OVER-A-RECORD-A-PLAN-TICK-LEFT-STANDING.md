# The hold-back now costs every pickable tick one ls-tree, and can hibernate a run

Shipped: `wakeSet` (`harness/handoff.ts`) drops the `phaseName === BUILD_PHASE`
arm, so the inbox leg answers for every phase. Narration that named a build
tick was re-homed in the same commit — `handoff.ts`, `chain.ts`'s
`inboxOnTip`, `inboxPending` (`harness/records.ts`), `refill.ts`'s header —
and `tests/harnessChain.test.ts`'s two chain-level titles lost "after a build
tick", the second gaining a drain-tick arm.

Two consequences worth a plan read, neither a defect I can file against the
tree:

1. **A git read per pickable tick.** The tip leg used to run only on a build
   tick's handoff; now any phase's answer with something pickable pays one
   local `ls-tree` of the inbox directory. Bounded and local, and the inbox
   window's own record leg already pays the same read per plan tick, so this
   is at worst a second `ls-tree` on a tick that was going to run one. No
   measurement taken — it was not worth a probe at this size.

2. **The two exceptions compose into hibernation.** A drain that exits clean
   over a record it cannot route is excluded by the first exception while the
   second withholds build, so a run with no other live slice hibernates with
   the record standing. `spec/harness.md`, *The phases* rules exactly that
   ("the run hibernates with the record standing rather than building past
   it"), so this is the ship target, not drift — but the same section's
   *The default `handoff`* paragraph still says a clean-exit wall's only bound
   is the run's budget, which now reads as true only for a wall that is not a
   standing inbox record. I narrated the exception at the site rather than
   touch the spec. If the sentence should say so, that is a human's edit.
