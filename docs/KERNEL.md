# The kernel and the method

> **Proposal, under measurement.** This page states where flume is pointed:
> a loop that decides nothing about content, and a transferable method that
> carries the judgment as prompts and gates. A bake-off measures it against a
> plain loop and against flume as it ships; until that result is in, the spec
> and the code are unchanged and `docs/INTENT.md` governs.

## Why

Flume's guarantees are worth keeping: a tick in its own worktree, a fence on
what it may commit, gates before trunk, one ship at a time, disk as the only
memory. Its cost is elsewhere. The chain package grew judgment in code: which
work exists, which finding is debt, which test is good enough, which entry
runs next, which slice of history an agent should read. Each of those is a
decision a model makes better from the repository than a heuristic makes from
a count, and each one, once in code, needs a suite to hold it. That is how a
loop runner reached 60k lines and a test suite three and a half times its
size.

A plain loop keeps the power in the project instead: one prompt, a fresh
process each turn, and back pressure from the project's own types, tests and
hooks. It decides nothing, so there is nothing in it to get wrong. What it
lacks is everything flume's guarantees give, and transfer: each project
re-authors its loop and its prompts by hand.

## The kernel

The kernel runs ticks and guarantees five things. Each is mechanism: it reads
an exit code, a path or a flag, and never the content of a file.

1. **Isolate, gate, fast-forward.** A tick runs in its own worktree. The
   project's gate commands run on its commit, and trunk fast-forwards only on
   exit 0, one ship at a time under a lock.
2. **Fence.** A commit that writes outside the paths its phase declares is
   reverted.
3. **Fuses.** A stop flag, a tick cap and a dollar cap the operator sets.
4. **Facts.** Each tick leaves a record of what ran, each gate's exit code,
   and what it cost. Facts, never verdicts.
5. **Baton.** A phase runs when its flag is present. Who sets the flag is the
   method's: a gate, a file the agent wrote, or the operator.

Parallel ticks are an option, off until a measured wait justifies them
(`docs/INTENT.md`, *When to stop*).

**The test for anything else:** would a plain loop plus the project's own gate
make this decision the same way? If the kernel would have to read content to
make it, it belongs in a prompt or a gate.

## The method

What the chain package is for is transfer: a project adopts a way of working
by pinning one version, instead of re-authoring prompts, gates and record
shapes by hand. That stays. What changes is what the package is made of.

A method holds three kinds of thing:

- **Prompts and guidance**, the agent's to read: what each phase does, how a
  plan entry is written, what counts as debt, when to stop. Judgment lives
  here, stated once, and the model applies it to the repository it is in.
- **Gates**, the project's to run: commands that exit non-zero on a refusal.
  A queue that fails its schema, a cite that does not resolve, a new test
  that is already green on the base commit. A gate may read content, because
  it answers with an exit code and the kernel reads only that.
- **A declaration**, the project's to fill in: its fence, its gate commands,
  its agents, the paths its phases read and write.

A method holds no code that chooses work. Context windows, history ranges,
routing bars, finding counts and filing order are instructions in a prompt,
or they are not needed: an agent reads `git log` itself.

**The name.** "Harness" names the whole apparatus around an agent, kernel
included, so it says nothing about what this package does. What it ships is a
way of working that a project adopts and can swap: a **method**. A project
pins one method, and a second method is a different way of working on the
same kernel.

## What moves

By module name, not yet read line by line:

- **Stays as content:** the prompts, the declaration and its skeleton, the
  queue's schema, the runtime ignore set.
- **Becomes a gate:** the queue schema check, the cite resolver, the
  red-at-base judge, the test runners' report reading.
- **Moves into a prompt, or goes:** the windows (inbox, derive, sweep,
  cursor, slice), git ranges, plan state beyond a stamp, filing order, refill,
  goals, standing refusals, put-down, CI lanes, and the sweep as a slice. About
  7k of the package's lines.
- **Becomes kernel mechanism:** what is left of the default handoff, as baton
  flags a gate or a file sets.

The same sort applies to the posture pages. A standard held only by "the
sweep's read" is either a deterministic check, which becomes a gate, or a
judgment, which the building agent applies when it writes the code. The
sweep survives only as what `docs/INTENT.md`, *When to stop*, already calls
it: an alignment run the operator starts, for the correctness defects a
reader finds in code that already merged.

## What the bake-off measures

One real change, replayed from a project's history: its parent commit plus
only its spec diff, built three ways in throwaway clones, never pushed.

- **A plain loop**: one prompt, `claude -p` until the agent writes a done
  marker, the project's gates as a pre-commit hook.
- **The kernel with a method**, once it exists.
- **Flume as the project pins it.**

Each is read on what `docs/INTENT.md` says success is: the quality of what
shipped (the original change's own tests run against it, then a blind read),
tokens and time, and how often the operator had to step in. The plain loop
against the kernel says whether the five guarantees pay for themselves. The
kernel against flume says whether anything left in the package earns its
place.
