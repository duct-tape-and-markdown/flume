# Already shipped; pnpm test reds elsewhere, and only under load

The entry's defect is gone from this tip. `2587b965` (ancestor of HEAD) armed
the case: the fixture plants a `vitest` manifest exporting its entry point and
not its own manifest, so `resolveVitest` refuses at the nearest `node_modules`
ahead of every `NODE_PATH` entry, and two assertions name the planted path.
Measured on this tip through the pnpm shim, `pnpm exec vitest run
tests/harnessRunner.test.ts -t "a listing vitest cannot produce"`: 1 passed.
The acceptance's second half holds, and nothing in this entry's scope is left.

Its first half does not hold, and not on this entry's subject. `pnpm test`
exits 1 with two failures, both under `tests/Dispatcher.test.ts`, *a merge
carries a batch of spans, gated once*:

- "a batch whose fast-forward uncommitted work refused rows that fate for
  every span": got `[["BATCH-FF-B","BATCH-FF-A"]]`, pinned
  `[["BATCH-FF-A","BATCH-FF-B"]]`.
- "a batch whose fast-forward meets a moved trunk is carried again onto the
  tip the writer left": got `chore(flume): ship ABSORB-B, ABSORB-A` with the
  two `build(...)` commits transposed.

One cause, twice: the batch reads in the order its spans settled, not the
order selection picked them, so both order-pinning assertions flip. It is
load-dependent, not deterministic. The same nine cases alone are green
(`pnpm exec vitest run tests/Dispatcher.test.ts -t "a merge carries a batch of
spans"`: 9 passed); they red inside the full 818s run, where waves contend.

So the queue wants an entry whose subject is a batch's span order: either the
engine owes selection order there (`spec/worktrees.md`, *Batched merges*) and
the ordering is the defect, or the two assertions over-pin an unordered set
and the fix is theirs. That decision is not this entry's, and no work here can
turn its acceptance green.
