# The queue default now answers in git's alphabet at its owner

Fixed at `DEFAULT_PENDING_REL` (`src/paths.ts`), not as a fold at `flume
check`: `harness/layout.ts` already states every layout name with forward
slashes (`QUESTIONS_DIR_REL`) and composes host-native with `node:path` at the
fs call, so the join-built default was the one layout name built the other way
round. `resolvePendingDir`'s `join` is the single host adapter now;
`cliHelp`'s `gitPath` wrap went inert and was dropped.

Two findings for plan, both outside this entry:

1. `OWNED_NAMES`' `.map(gitPath)` (`tests/cliHelp.test.ts`) is now wholly
   inert — every owner name is a `/` literal. Kept, because dropping it is
   silent: `unmistakableName` keys a multi-segment name on `/`, so an owner
   that went back to a `node:path` join would fall *out* of the judged set on
   the windows lane instead of redding in it. A windows `laneTests` pin over
   the whole family — every owned layout name equals its own `gitPath` fold —
   would cover what this entry pinned for the queue default alone. No
   host-neutral form of it exists: the two alphabets are one string on posix,
   which is also why this entry shipped with no `tests[]` line.

2. `queueDir` (`harness/layout.ts`) folds the whole absolute answer, root
   included, while its sibling `underStateRoot` passes a root through
   untouched and says why. Under an absolute win32 state root the two hand
   back siblings in different alphabets: `C:/x/.flume/plan/pending` beside
   `C:\x\.flume/plan/questions`. Unmeasured (this repo's roots are
   repo-relative), so a shape finding, not an observed break.

Flake, unrelated: `tests/Dispatcher.test.ts` > "a wave's first shipped entry
leaves the queue on disk while a sibling's agent is still running" red once
under a loaded full `pnpm test` (`queueWhileSlowRan` undefined), green alone
and green over its whole file. It races a slow sibling, so it can red a
judge's merged run with nothing wrong in the span.
