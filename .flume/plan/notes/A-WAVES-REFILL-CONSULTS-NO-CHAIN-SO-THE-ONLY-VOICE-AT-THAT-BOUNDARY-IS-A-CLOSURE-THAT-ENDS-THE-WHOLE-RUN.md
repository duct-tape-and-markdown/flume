# The refill hook landed whole; its one declared consumer is still unwritten

The engine mechanism shipped as the entry states it, and with it the rest of
the cited section, which the entry's `files` did not predict: the
`refillsClosed` report on `TickResult`, on the tick verdict and on a walled
wave's verdict (`WaveWallHeld` carries it to `settledWaveVerdict`), and the
singleton refusal at chain load, which `spec/chain.md`, *A dead declaration
is refused at load* already listed as a decidable instance.

Two things the next derive should look at:

1. **The harness declaration is unshipped.** `spec/harness.md`, *An
   operator's record outranks the next build entry* rules that build's
   `shouldRefill` closes a wave once trunk has gained a record under the
   inbox directory since the wave began, and that the policy holds while the
   inbox slice is enabled. `harness/chain.ts` declares no `shouldRefill`, so
   that sentence has no mechanism behind it. The engine side is now there to
   declare against: `gainedPaths` is repo-relative in git's spelling and
   `stateRootRel` composes the inbox prefix, so the predicate is a
   `startsWith` over one prefix and needs no git.

2. **A pinned count moved.** `tests/examples.test.ts` called `shouldRun` one
   of four interpretation points; `spec/chain.md`, *What a hook receives*
   says five. Corrected here (`engineering.md`, *Narration is the ladder's
   bottom rung*, the count bullet). `docs/CHAIN-AUTHORING.md`'s §1 phase
   table is pinned to `Phase`'s declaration order, so the row shipped with
   the field; no other page enumerates `TickResult`.

The decline and the throw are one record: a `message` where there was a
throw, and nothing else distinguishes them. Nothing downstream branches on
which happened, which is what the section asks for.
