# Does a default tick's `--settings` word get to cost win32 the shim fallback?

Build shipped the memory exclusions as inline JSON on every default `claudeCode`
argv (`0227a917`, `invocationSettings`, `src/claudeCode.ts`). That word carries
whitespace and quotes, so `wordShimRetryWouldRewrite` (`src/spawnShim.ts`) now
refuses the win32 shell retry for *every* default agent, not only one declaring a
budget. Consequence on win32: an operator whose `claude` is an npm `.cmd` shim —
a binary node cannot spawn directly — cannot run a default tick at all. The
refusal is loud and names the remedy; nothing degrades silently.

The build note left this open on purpose ("a human may want the file form
anyway"), and it is the one call here the corpus underdetermines.

## What the corpus already says

- `spec/cli.md`, *win32 is a supported host* — win32 is supported, and its
  **Spawn discipline** consequence requires direct-spawn → win32 `ENOENT` →
  shell retry for any runtime spawn of a non-exe binary, with **one** declared
  exception (the inline-exec path, `spec/prompt.md`). This refusal is a second
  exception that section does not carry.
- `spec/chain.md`, *Per-phase agent assignment* — names the two flags and says
  only that "a settings file the adapter passes itself applies either way". It
  does not say the default arm passes one, nor that it carries memory
  exclusions, nor that `--setting-sources project` alone leaves the operator's
  memory arriving through the binary's ancestor walk. The section now
  understates `src/`.
- `docs/CHAIN-AUTHORING.md` §4 (`inheritUserSettings`) states all of it,
  including the win32 cost and both remedies. So the consumer surface is
  current and the spec corpus is behind it.

Checked besides: `git log` carries no prior ruling on a settings-file form
(`-S claudeMdExcludes` names only the shipping commit), and
`.claude/skills/platform-facts/node-refuses-cmd-shim.md`, *Node refuses to spawn a `.cmd` shim without
a shell* rules the fallback itself but says nothing about an argv it cannot
carry.

## Options

**A — declare the exception, keep the refusal.** `spec/chain.md` states what the
default arm passes and why the source selection alone is insufficient;
`spec/cli.md` names this as the second declared exception to the spawn-discipline
consequence, with the remedy (a binary node spawns directly, or
`inheritUserSettings: true` on an agent declaring no `budget`). Cost: a win32
operator on a shim install either changes how `claude` is installed or re-admits
their own memory — the leak the change closed.

**B — pass a settings file instead of the inline word.** Build measured the
relief as conditional: the file's own path becomes the word, so a path carrying a
space (or any `cmd.exe` metacharacter) refuses exactly as before, and the file is
an artifact a killed tick can orphan. Homing it under the engine's state root
rather than the temp dir bounds the orphan and not the space. A fix whose relief
depends on a path property nobody can bound is complexity chasing a tail
(`.claude/rules/collaboration.md`, *Complexity is a signal, not a challenge*).

**C — a channel that needs no argv word at all** (an env var carrying the
exclusions). Unverified: nothing probed here says the binary accepts
`claudeMdExcludes` outside `--settings` or a settings file. This option needs a
probe before it is one.

## Recommendation

**A.** It is the simple answer, it is already what ships, and B buys a
conditional win for an on-disk artifact. What would flip it is one external fact
this host cannot probe — whether an npm `.cmd` shim is the common Windows install
of Claude Code. No win32 host is declared for this repo (the `windows` lane runs
the suite, not a real `claude`), so that probe is the operator's or a declared
win32 capability's.

Either answer owes the `spec/chain.md` sentence, which is behind `src/` until it
lands.

## Second, smaller ask

`inheritUserSettings: true` is now doing two jobs: inherit the operator's
configuration, *and* be the only shape whose argv keeps the win32 fallback. If
that coupling is wrong, the fix is a separate knob (an agent that excludes the
operator's memory through a form the shell retry can carry) — say so and it
files as an entry; left as is, the coupling is what docs already teach.

## Since this was filed: the byte set has one home, and two readers

`THE-WIN32-HOST-FENCE-QUOTES-A-WORD-CMD-EXE-STILL-REWRITES` shipped
`UNSUSPENDED_BY_CMD_FENCE` (`src/shellWord.ts`) as the gap set — `"` `^` `%` `!`
— and `wordShimRetryWouldRewrite` now reads that half rather than respelling it.
So the refusal this question is about and the win32 budget-hook fence (which
throws on the same bytes as the agent is built) are two readers of one set, not
two sets. Whichever option lands, the `spec/chain.md` sentence it owes can rule
the set once rather than per site.

One byte in it is refused without a measurement: `^` is a metacharacter
`cmd.exe` acts on, but no host here can measure what the double fence does to
it, so it is in the set on the conservative reading and declared as such at the
site. A `windows` lane that measures it — or a declared win32 capability, which
option **A**'s recommendation already says this question waits on — could narrow
the set and, with it, how many default argv words the shim fallback refuses.
