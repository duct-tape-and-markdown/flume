# The one-deriver gate reads the cursor at the commit, not off disk

Shipped: `one deriver` in `harnessGates`, wired to `plan-inbox` alone beside
goal-rank/new-blocker; `DERIVE_CURSOR` back in the inbox window and prompt as
a bound on filing (the key last existed as the retired stamping leg, 1da3278b7).

1. **The entry's note suggested `readCursor`; the gate cannot use it.** An
   `afterCommit` gate's `flumeDir` is the *primary* checkout's state root
   (`GateSite.flumeDir`), never the tick's worktree, so a disk read answers
   about another tree. The gate reads
   `planStatePath(stateRootRel, cursorSlice("derivedThrough"))` at
   `ctx.commitSha` and takes the value through `judgeSliceState`. The window
   leg does use `readCursorBounded` — it runs inside the tick.

2. **Only a cite inside `specLocus` is judged.** A `per` may name a declared
   posture page, which derive's cursor is never drawn past; refusing one would
   wall the drain over a page it is the only slice reading. Entailed by "spec
   section", but a narrowing a reader of the ruling may not expect.

3. **Two standing claims were superseded, not merely extended.**
   `harnessChain.test.ts`'s "the inbox drain leaves the derive cursor
   untouched" asserted the drain is handed *no* `DERIVE_CURSOR` arg at all; it
   now asserts the value is handed over while derive's state *path* is not, so
   the block cannot send the tick to repair a cursor its fence reverts. The
   same file's discipline-roster rows grew a drain-only arm.

4. **The `pins[]` title did not exist.** The roster pin's forward arm was
   titled "...'s gate roster names every gate the package's discipline set
   holds"; it is now the entry's line verbatim. Its back-arm sibling kept its
   own title.
