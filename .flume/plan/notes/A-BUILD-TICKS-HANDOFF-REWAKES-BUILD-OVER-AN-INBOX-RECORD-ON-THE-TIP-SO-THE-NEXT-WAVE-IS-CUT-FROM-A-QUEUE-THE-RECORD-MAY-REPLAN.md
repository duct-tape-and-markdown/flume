# The hold-back is unconditional on the drain being enabled

Shipped as the section states it: after a build tick, build is withheld while
`inboxPending` answers true over `tipRecords(repoRoot, stateRootRel)`. The
read is a thunk the factory composes and the wake set asks only on build's
own leg, so no plan slice pays a git read.

Observed while placing it: nothing in the exception consults
`slices.enabled`. A consumer that disables `plan-inbox` and leaves an inbox
record on the tip gets a hold-back with no phase that can lift it — build's
own handoff withholds build every tick, and a declaration enabling build
alone hibernates with the record standing. For this repo the case cannot
arise (all three slices enabled), and the fix would have to name a slice,
which the wake set deliberately never does (`harness/handoff.ts`, *No slice
is named here*). So the candidate homes are the section — stating that the
hold-back is the enabled drain's — or `flume-harness check`, which already
reports declaration combinations an operator cannot otherwise see. Filed as
an observation, not built around.

Second note, smaller: `recordFiles`, `listRecords` and `recordsPending` now
take the queue roster as a third parameter defaulting to
`RECORD_DIR_NAMES`, so the drain's listing and the inbox-alone read are one
walk rather than two readings of a directory. `inboxPending` is the only
non-default caller today; a second one would be a sign the roster wants to
be a named set rather than an argument.

The fail-open direction on the inbox read is *standing*, i.e. an unreadable
tip queue withholds build and wakes the drain, which then refuses in its own
window. That is the conservative direction but it is a wall only the run's
budget bounds — same shape as the clean-exit wall the module already
documents.
