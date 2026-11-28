# The one-line spelling has a fourth listing, and it wants a different fix

Landed: `oneLinePath` (`src/paths.ts`), beside `gitPath` — a reported path
carrying `\n` or `\r` comes back JSON-quoted, an ordinary one unchanged.
Called from the `<prior-attempt>` block's blamed-files and not-shipped
footprint renders (`src/Prompt.ts`), `writablePathsGate`'s `details`
(`src/builtinGates.ts`), and `unspellableTouched`
(`harness/declaredGates.ts`), whose hand-rolled `JSON.stringify` is now that
call.

For plan: two listings in the same prompt — `pathLines` and
`effectiveFenceLines` (`src/Prompt.ts`) — join one *declared* path per line
the same raw way, and the schema admits a line break there
(`path: z.string().min(1)`, `src/PendingSchema.ts`). Not routed through
`oneLinePath`, deliberately: those lines state the globs `matchesAny`
actually enforces, so a quoted one would print a pattern the matcher does not
use and the agent would read a fence it cannot satisfy. The fix for that
family lands at the schema — refuse a declared path carrying a line break, as
`pidClaim.ts` already refuses one in a state root — not at the renderer. An
entry either way; the renderer is the wrong door.

`pendingGate`'s `details` comma-joins declared paths rather than listing one
per line, so it is not this shape and needs nothing.

The prior attempt on this entry carried the same four source edits and was
reverted at `afterMerge` by the batch-pick-order flake in
`tests/Dispatcher.test.ts` that `A-BATCHED-MERGE-CASE-ASSERTS-NO-ORDER-TWO-RACING-AGENTS-DECIDE`
has since fixed — nothing in this work was implicated, so it is re-landed as
it stood, with the one-line case placed so it no longer orphans the
`computeStateRootRel` comment it was inserted under.
