# Fence-glob line refusal landed; two neighbours left unaddressed

Shipped: `validateGlobDialect` is now `validateDeclaredGlobs` (src/chainLoad.ts)
— one walk over the same lists, two refusals per glob. The line refusal rides
`rendered` on each list descriptor, true for `writablePaths` and
`entryChannelPaths`, false for `partitionIgnore`, and the carve-out is pinned
rather than inherited (tests/chain.test.ts, "a partitionIgnore glob a line
cannot hold loads, since no block renders it").

Two neighbours a next tick may want, both deliberately out of this entry:

1. `harness/declaration.ts`'s `globs` shape carries the *dialect* refusal at
   the parse, so a consumer gets field+index on the line they edit; the line
   refusal is not there, and a harness consumer therefore learns of a fringed
   glob from the engine's phase-named message instead. Left out as a second
   opinion over a value the engine already refuses — the same reason that
   shape declines to re-refuse `partitionIgnore`. If the sharper issue path is
   wanted, the shape is the one edit.

2. A fringed or broken `partitionIgnore` glob is still a live silence at the
   *matcher*, not the render: `globToRegex` compiles it to a pattern matching
   no path git reports, so it ignores nothing, every entry touching the
   declared-shared path collides, and the wave serializes while reporting a
   correct run. That is the same symptom the dialect refusal exists for on
   that field, one byte class over. Not filed as render-shaped, since no block
   states the list; a `matchesAny`-shaped entry would cover all three lists at
   once and subsume the carve-out above.

Flake, not from this change: tests/Dispatcher.test.ts:8777 ("a wave's first
shipped entry leaves the queue on disk while a sibling's agent is still
running") failed once under a full `pnpm test` — `queueWhileSlowRan` undefined,
no blown-wait finding — and is green alone. It drives `staticLoader`, which
never reaches the chain load.
