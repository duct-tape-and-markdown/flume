# The win32 fence refuses; the byte set now has one home

Shipped: `UNSUSPENDED_BY_CMD_FENCE` (`src/shellWord.ts`) is the gap set
(`"` `^` `%` `!`); the win32 arm throws on it naming the word and the byte;
`wordShimRetryWouldRewrite` (`src/spawnShim.ts`) reads that half rather than
respelling it, so the retry's set is unchanged (same alphabet, one home).
`budgetHookCommand` carries the throw out — it surfaces where
`validateBudget` does, as the agent is built. Documented on
`docs/CHAIN-AUTHORING.md` under `budget`.

Three things for the next derive:

1. **The judge's base run cannot see a new test helper.** The prior attempt
   reverted base-uncollected only because `tests/shellWord.test.ts` imported
   a new `tests/helpers/platform.ts`. So any entry whose `tests[]` line lives
   in a file importing a *new* helper reds, whatever the fix. This tick
   imported `withPlatform` from `tests/helpers/fakeAgentChild.ts` (exists at
   base) instead. Consequence: the platform stub still has two homes — that
   helper and a private copy in `tests/setupWorktree.test.ts` — and
   `fakeAgentChild.ts`'s header does not cover a caller that drives no child.
   The one-home extraction is still owed and must ship as its own entry with
   `pins[]` only, or with `tests[]` lines in files that do not import the new
   file.

2. **The caret is refused without a measurement.** `^` is a metacharacter
   `cmd.exe` acts on, but no host here can measure what the double fence does
   to it, so it refuses rather than being quoted on a guess. Declared at the
   site. A `windows` lane that measures it could narrow the set.

3. `questions/win32-default-settings-word-costs-the-shim-fallback.md` is
   adjacent: that refusal and this one are now two readers of one byte set.
   Whichever option lands, the spec sentence can rule the set once rather
   than per site.
