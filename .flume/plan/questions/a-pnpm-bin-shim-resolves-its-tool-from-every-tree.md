# A pnpm `.bin` shim resolves its tool from every tree — where does that fact live?

A measured toolchain fact with no home the loop can write.
`THE-UNLISTABLE-TREE-CASE-DRIVES-A-RESOLUTION-THAT-REFUSES` shipped green and
vacuous on it, and it rides a code comment in
`tests/harnessRunner.test.ts` now — the copy CLAUDE.md says the harness should
own instead. Its home is `.claude/rules/platform-facts.md`, which build's
fence excludes and plan's writable paths exclude, so no autonomous phase can
land it.

## The fact, measured on this tree

`node_modules/.bin/vitest` exports `NODE_PATH` before it execs node:

```
<root>/node_modules/.pnpm/vitest@2.1.9_.../node_modules/vitest/node_modules
<root>/node_modules/.pnpm/vitest@2.1.9_.../node_modules
<root>/node_modules/.pnpm/node_modules
```

The second entry is the shimmed package's own virtual-store directory, and it
carries a link to **the package itself** beside each of its dependencies. So
in any process that shim spawned, from a temp directory holding nothing but a
`package.json`:

- `vitest/package.json` → resolves (the tool itself)
- `vite/package.json` → resolves (a dependency of the tool)
- `zod/package.json`, `tsx/package.json` → `MODULE_NOT_FOUND`

The build note attributed this to the hoisted store
(`.pnpm/node_modules`). Refuted: that directory holds 39 packages and vitest
is not among them, and `NODE_PATH` set to it alone still refuses. It is the
tool's own peer directory that answers.

**Consequence.** A fixture standing in for a tree where the tool is *not*
installed is inert under `pnpm test` and sound under a direct
`node <entry> run` — green either way, vacuous in the lane that matters. The
remedy is structural arming: plant `node_modules/<tool>/package.json`
exporting something other than the subpath under test, which the nearest
`node_modules` refuses ahead of every `NODE_PATH` entry, whatever the invoking
shim put there. Never lean on the absence of a `node_modules`.

## Options

1. **Land it as a `platform-facts.md` section.** Draft below. The fixture
   comment then shrinks to a pointer in the same commit
   (`engineering.md`, *Narration is the ladder's bottom rung*).
2. **Decline — it is fixture-local, and the comment is its home.** Cost: the
   next fixture standing for a missing dependency repeats the vacuous green,
   and the cite only reaches an agent that already opened that file.

**Recommendation: 1.** The page's own bar is met — external, no test can pin
it, and rediscovering it already cost one shipped-vacuous case. It is also
not vitest-specific: it holds for any `.bin` shim pnpm writes, so every
future runner probing a tree for its own tool inherits it.

## Draft

> ## A pnpm `.bin` shim resolves its own tool from every tree
>
> `node_modules/.bin/<tool>` exports `NODE_PATH` holding the shimmed
> package's virtual-store directories — including
> `.pnpm/<pkg>@<ver>/node_modules`, which links the package itself beside
> each of its dependencies. In a process that shim spawned, a bare specifier
> naming the tool, or any dependency of the tool, resolves from **any**
> directory, one holding no `node_modules` at all included; the project's
> other dependencies do not. Measured on pnpm's vitest shim, node 22.
>
> So a fixture standing in for a tree where the tool is absent cannot be
> spelled as a bare temp directory: it is inert under the package manager's
> own test command and sound under a direct `node <entry>` spawn, which is
> how such a case ships green and vacuous. Arm the tree structurally —
> plant `node_modules/<tool>/package.json` exporting something other than
> the subpath under test — since the nearest `node_modules` refuses ahead of
> every `NODE_PATH` entry whatever the invoking shim put there. The fact
> expires when pnpm stops exporting `NODE_PATH` from its shims.
