# Is a state root whose path no line of block text holds a supported root?

`spec/loop.md`, *The loop lock and the tip claim* states the tip claim's third
line:

> the state root the holder resolved on the third, so a refusal names the root
> that holds the tip beside the one refused

It says nothing about which roots that line can spell. Two writers of that same
value now answer differently, and the tree holds both.

**Verified on disk this tick.**

- `renderPidClaim` (`src/pidClaim.ts:121`) **refuses** a `stateRoot` that fails
  `blockLineHolds` (`src/blockLine.ts:48`): a line break anywhere in it, or
  whitespace at either end. The throw leaves `stakePidClaim`'s `EEXIST` filter
  (`:364`) untouched, so it propagates out of `acquireTipClaim`
  (`src/git.ts:1444`) as a plain `Error`, not a `TipClaimHeldError`.
- Both tick entrypoints take that claim with the resolved root straight:
  `src/cliLoop.ts:239` and `src/cliTick.ts:187`, off
  `const flumeDir = env.FLUME_DIR ? resolve(env.FLUME_DIR) : own`
  (`src/cliStateDirs.ts:253`). Nothing between the door and the claim tests the
  spelling.
- `stampWorktree` (`src/worktrees.ts:243`) **supports** exactly those roots.
  `STAMP_TERMINATOR`'s doc (`:191`) states the case in words — "the file a root
  at `a\nb` stamps holds two lines and reads back as `a\nb`" — and 1a7040ca's
  body rejected the pid claim's route by name: "a trailing space is a legal
  directory name, and `blockLineHolds` would refuse a root an operator may
  legitimately hold."

So a repository at `/home/x/re<newline>po`, or a `FLUME_DIR` with a trailing
space, has a worktree stamp that round-trips and a tip claim that aborts every
`flume tick` and `flume loop` — with a message about a guard file's third line,
three layers below the value the operator must change.

Both sites are individually defensible: the claim's third line *is* block text
and `parsePidClaim` (`src/pidClaim.ts:143`) trims it, while the stamp is a whole
file. Neither page ranks them, so the engine supports a root and refuses it at
the same time.

## Options

1. **Declare such a root unsupported, and refuse at the door.** One check where
   the root is resolved (`src/cliStateDirs.ts`), naming the root and the byte,
   so the operator reads it before anything on disk moves —
   `engineering.md`, *Loud or nothing*: an error at the point of detection.
   Cost: a spec sentence in *The loop lock and the tip claim* (or wherever the
   state root is introduced) saying so, and `stampWorktree`'s round-trip for
   such a root becomes dead generality to retire or to declare.
2. **Support it, and give the claim's third line a spelling that survives.**
   `oneLinePath` (`src/paths.ts:120`) already quotes a reported path that a line
   cannot hold; the claim's writer could do the same and `parsePidClaim` decode
   it, dropping the trim. Cost: the third line stops being the holder's own
   spelling pasteable as-is, which is what `renderPidClaim`'s doc gives as its
   reason for refusing rather than quoting; `statedStateRoot`'s two readers
   (`TipClaimHeldError`, `flume status`) then report a quoted root.
3. **Leave both and declare the divergence at the stamp.** Cite the sibling's
   opposite choice in `STAMP_TERMINATOR`'s doc so the next reader does not
   shrink one to the other (`engineering.md`, *The fix lands at the mechanism*).
   Cost: the operator-facing defect stands — the engine still supports the root
   for one artifact and kills the run for another.

**Recommendation: 1.** The stamp's round-trip is generality nothing asked for,
and it is the pid claim's refusal that decides the question in practice today —
a root the tip claim will not spell is a root no run can use, whatever the stamp
can hold. 1 moves that refusal to where the operator can act on it and costs one
spec sentence; 3 documents a split that still fails ticks, and 2 buys a rare
path at the price of the one surface two refusals report a root to a human on.

This is a spec edit either way: no autonomous phase can write `spec/`, and an
entry filed from here would be encoding a ruling nobody has made.

Source: plan-sweep rotation over `src/pidClaim.ts` and `src/worktrees.ts`
(3af687d0, 1a7040ca).
