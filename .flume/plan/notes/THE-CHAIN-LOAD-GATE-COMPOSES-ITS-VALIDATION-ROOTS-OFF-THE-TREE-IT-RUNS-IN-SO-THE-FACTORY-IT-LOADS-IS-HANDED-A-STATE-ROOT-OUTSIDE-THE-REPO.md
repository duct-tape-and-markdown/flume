# chainLoadGate's load now addresses the checkout; FlumePaths still names one root for two jobs

Landed: `chainLoadGate` pairs `flumeDir` with `ctx.checkoutRoot`, the address
its sibling `pendingGate` already reads. The declared divergence above the
load is gone — there was nothing to declare, since the pairing it defended
is what made `stateRootRel` absent. Which file loads stayed `configDir`'s to
say, so the committed file and the untouched-path skip are unchanged.

Observed, for plan to weigh:

- `FlumePaths.repoRoot` carries two jobs at a gate point: *the tree the file
  being loaded lives in* and *the checkout the state root belongs to*. They
  are the same tree for a tick and different trees for a gate, and the
  engine resolves the split only because `configDir` names the file
  independently. Any future caller loading a committed module off a worktree
  must rediscover the same pairing by hand. A gate-side load the engine
  reports — one that takes the site and composes the triple once — would
  close it (`engineering.md`, *A fact the engine holds is reported, never
  rediscovered*). Not filed: one caller today, so the shape is debt, not a
  defect.

- Same fix, second effect worth naming: the validation load's
  `Chain.worktreesBase` now resolves against the checkout, so a chain
  declaring a base relative to `repoRoot` is judged at the root a tick
  resolves it at. No test covered that before or after; it rides the two
  cases this entry shipped.

- `tests/Gate.test.ts`'s `ctx` fixture had stated that no case in the file
  gates inside a worktree. Three now do, through one `gatedSpan` helper that
  states the roots the dispatcher keeps apart. A chain factory's only channel
  back to a gate test is a file it writes under the roots it was handed — the
  offset case reads `observed.json` under `flumeDir` — because a gate reports
  a verdict and never the chain it loaded.
