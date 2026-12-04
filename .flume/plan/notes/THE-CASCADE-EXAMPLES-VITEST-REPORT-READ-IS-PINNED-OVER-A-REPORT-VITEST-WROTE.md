# The cascade example's report read now runs over vitest's own stdout

Both pins land in `tests/examples.test.ts`, in a new block beside the
hand-authored one: a fixture vitest project in a temp dir (one test file, a
per-run unique title, `node_modules` by symlink), and cascade's shipped
`vitest` gate driven over it. The gate really spawns and really reads its own
captured stdout — only the launcher is substituted, through an `api.shellGate`
that swaps `pnpm vitest` for node over vitest's resolved entry point and passes
the chain's flags through unread. The rewrite is counted and the built gate's
`command` is asserted to be exactly the relaunched argv, so a chain that stopped
routing its suite through a shim reds rather than spawning something else.

Three things the next tick may want:

1. The hand-authored payload stayed on the refusal arms, and its two **vacuity**
   legs are still credits over that payload (a green verdict needs them,
   `engineering.md`, *A green verdict is proven non-vacuous*). The agreement
   claim is now carried by the new block; if plan reads the acceptance as "no
   hand-authored credit anywhere", the old block's vacuity pins are what would
   have to go, and that trade is worse.

2. The gate context builder the two blocks share (`ctxJudging`) moved to module
   scope in that file; the old block's `ctxNaming` is now a one-line delegate.

3. Cost, measured on this host: 5 nested vitest spawns, ~3.3s added to the
   default lane (one trivial test file per spawn, ~0.65s each). `resolveVitest`
   (`harness/index.ts`) is now imported by `tests/examples.test.ts` — the first
   harness import in a file otherwise about `examples/`. It is the only
   sanctioned way to reach vitest without composing a `node_modules` path or
   paying a shim's state (`platform-facts.md`, *A package-manager shim carries
   the manager's state into a gate*); worth knowing if a lens later reads that
   file as harness-free.
