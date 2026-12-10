# The queue check follows the write's tree; no rel reached the argv

Shipped: `queueWriteOutcome` now reads the tree off the provider's payload
(`cwd`, already read to place a relative `file_path`) and rebases the state
root onto it before measuring or listing the queue — `rebaseOntoTree` over
`computeStateRootRel`, the one spelling both gate points and the ledger's
landing rewrite use. The refusal names the queue at the tree's own offset.

Divergence from the entry's plan, worth plan's attention:

- **No rel flag was added to the armed command**, and `harness/agent.ts` is
  untouched. `stateRootRel` is a pure function of the two absolutes the argv
  already carries, so a fourth flag would be a second stored copy of a
  derivation (`engineering.md`, *Derived state is computed, never restated
  beside its source*) — and `undefined` has no unambiguous spelling on an
  argv: `""` collides with a `flumeDir` equal to `repoRoot`, and a
  JSON-encoded value carries quotes, which `hostShellWord` refuses on win32.
  `ledgerIn` (`src/pendingLedger.ts`) is the precedent: it calls
  `computeStateRootRel` at the site from the two roots it holds.

- **The chain load stays at the dispatcher's `configDir`.** Unchanged, and
  deliberate: the extension this decode must agree with is the one
  `pendingGate` was built from, and a write landing in a worktree says
  nothing about which file is the chain. Only the queue's location follows
  the tree; both roots move together, because `readQueueOnDisk` descends from
  the state root to the queue.

Observed, not filed: the check reads only the tree's queue, so a write aimed
at the *primary* checkout's queue draws silence. That write is outside every
slice's fence and reverts anyway.

Test: the worktree case drives the real armed command over a linked worktree
under the state root, and pins that the same file read from the primary tree
stays silent — the tree is what decides, not the path.
