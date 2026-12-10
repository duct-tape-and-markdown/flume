# The loader refuses four fields on a singleton, and the page now names each

The probe drives `loadChainModule` over a singleton phase declaring every
field `Phase` declares, then narrows by whichever field each refusal names:
today that yields `entryChannelPaths`, `scopeWritesToEntry`, `shouldRefill`,
`shipped`, and the narrowed declaration loads. A roster line the engine adds
reaches the case with no test edit; the probe's field map is pinned equal to
`Phase`'s declaration first, so a field the interface gains cannot go
unprobed.

Two observations for the next derive:

1. `entryChannelPaths` is refused on a singleton in **both** spellings — with
   the flag the flag is refused, without it the channel is — so a singleton
   can declare the channel in no form at all. Its row names only the flag
   refusal, which is the honest statement of the roster line; the
   singleton-unreachability composes across the two rows rather than being
   restated in one. If plan wants that composition stated outright it is a
   prose call on the page, not a loader fact.

2. The refused set is a loader fact with no reporting surface: the probe has
   to rediscover it one load at a time, because `DEAD_PHASE_DECLARATIONS`
   (`src/chainLoad.ts`) is private and the refusal is one error per load. That
   is fine for a doc pin, but a consumer wanting to list "what a singleton may
   not declare" has no door (`engineering.md`, *A fact the engine holds is
   reported, never rediscovered*). Not filed: no consumer has asked, and an
   export with one caller would not earn it.

Mechanics: the per-row read is new — `rowOf` (`tests/helpers/docSections.ts`),
sharing its table cut with `rowNamesOf` through `tableRowsOf`. §1's two
`DocWalkRequest` consts moved to module scope in `tests/examples.test.ts` so
the new case shares the anchored cut rather than spelling a third one.
