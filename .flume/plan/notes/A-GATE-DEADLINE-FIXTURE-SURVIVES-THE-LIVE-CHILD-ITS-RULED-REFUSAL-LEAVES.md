# The gate-deadline block's children moved off the fixture; nothing pins that they stay off

Shipped as filed: one block-level `childCwd` (the host temp root) now carries
every child in `shellGate under a chain-declared gate deadline` — the gate
site's `cwd`, which is the one field `shellGate` reads off it, and the three
direct `exec` spawns. `dir` still composes the site's state-root paths and is
now no child's working directory.

Probed, not argued: a `/proc/*/cwd` sampler across the block's run reports six
live processes holding a `flume-gate-deadline-*` fixture on the pre-fix tree
and zero on the tip. Full default lane green (2720 passed, 81 files); tsc 0.
A windows run on a tip carrying this is the acceptance's own proof.

Two things for the next derive:

1. **The property is prose-only.** "No case in this block spawns in the
   directory `afterEach` removes" lives in a doc comment above `childCwd` and
   nothing above it holds it (`engineering.md`, *Narration is the ladder's
   bottom rung*). The predicate is checkable in principle — a spawn whose
   `cwd` is a fixture its suite removes — but it wants a vocabulary the suite
   does not have, and no drift has been measured, so I left it unresolved
   rather than ship the generator. Debt, not a queued entry, unless a second
   block grows the same race.
2. **The sibling disposition is two-of-three by ruling.** `abortAtCap`
   (`src/Prompt.ts`) rejects on the signalled child's `exit`; the gate deadline
   refuses without waiting, per `spec/chain.md`, *Supervisor policy is a
   chain-overridable default*. The two teardown surfaces diverge on purpose and
   the fixture pays it. If a fanout wave's teardown ever reds on a locked
   worktree (`src/worktrees.ts` names the class), that is the production half
   d468d203 worried about — an engine question for a human, not a fixture one.
   Nothing in `src/` changed here.
