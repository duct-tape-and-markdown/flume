# The per-tick rebind block is spelled twice, and nothing holds the two in step

All four rebinds `render` (`src/Dispatcher.ts`) takes off its freshly-loaded
chain are now pinned: `bounds` by the grace sibling, and `pendingDir`,
`entryExtension`, `maxEntryDepth` by the three cases this tick shipped. Each
reds only when its own rebind is dropped (verified by dropping each line in
turn).

Observed while doing it: `tick` rebinds **five** fields off the chain
(`bounds`, `gateBounds`, `entryExtension`, `maxEntryDepth`, `pendingDir`) and
`render` rebinds four of them — the same four lines, in the same order, with
`gateBounds` correctly absent because a preview runs no gates. Two copies of
one sequence (`engineering.md`, *A module is one job*: "A second copy of a
sequence"). A sixth per-tick rebind added to `tick` reaches `render` only if
its author remembers the second site; nothing typed, pinned or gated holds
them in step, and the symptom is exactly what these three pins describe — a
preview answering off an engine default the chain overrode. The target shape
is one private rebind taking the loaded chain, with the gate half left at
`tick`'s site or passed as a flag. Behavior-free today, so debt rather than a
queued entry; it bites the moment a fifth queue-shaped knob lands.

Second observation, for whoever reads these pins later: the `entryExtension`
and `maxEntryDepth` arms are only observable as a **refusal**, so both cases
declare a phase with `writablePaths: ["src/**"]`. A phase declaring the queue
directory writable takes `readPendingForDecision`'s repair carve-out
(`src/pendingLedger.ts`) and reads an empty queue instead of throwing, which
would turn either pin into a green over nothing. If those fences are ever
widened, the pins go vacuous silently.
