# The refill closure already reports on both surfaces; shipped in da9317d41

Parked: the acceptance criterion is green on this entry's base, so every
`tests[]` line would be green-on-base and revert the commit.

`da9317d41` landed the whole cited section, not just the hook. On the tree
this tick was handed:

- `RefillsClosed` — `tipSha`, optional `message` — is declared and exported
  (`src/tickVerdict.ts`, `src/index.ts`).
- `TickResult.refillsClosed` (`src/Phase.ts`) and `TickVerdict.refillsClosed`
  (`src/tickVerdict.ts`, shaped in `buildTickVerdict`) both carry it, omitted
  when the chain closed nothing.
- The wave leg holds it and folds it onto the leg result (`src/waveTick.ts`),
  a walled wave carries it out through `WaveWallHeld` (`src/waveMerge.ts`),
  and the dispatcher passes it to both the result and the verdict
  (`src/Dispatcher.ts`).
- Four cases in `tests/Dispatcher.test.ts` ("the chain's voice at the refill
  boundary") assert the decline's tip on result and verdict, the throw's
  message on both, and absence on a declining-free and an undeclared wave.
  All five pass on this base.

Nothing classifies the closure, and the shipped shape is the record the
entry's `interface` asks for, not the rejected boolean.

Why this re-derived: the prior tick's note on
`A-WAVES-REFILL-CONSULTS-NO-CHAIN-...` says so in its first paragraph and
still stands undrained in `.flume/plan/notes/`. Deriving against a section
while that section's own build note sits undrained re-files work plan was
already told about.

One real gap the entry's `files` implies and the tree does not hold:
`tests/cliVerdict.test.ts` has no refill case, so the fact's survival across
the verdict's disk write/read is unpinned. It survives by construction —
`writeTickVerdict` stringifies the whole record and `isTickVerdict` is a
roster guard over the always-written fields, pass-through for the rest — so
it is a pin, not a fix, and it needs its own entry with a `pins[]` line.
