# The suffix match was the live defect; the locator is now a declared divergence

Both sites landed in `examples/cascade-chain.ts`.

`isDeclaredFile` now composes `gitPath(relative(ctx.cwd, reported))` and
compares exactly — the runner's own spelling (`harness/vitestRunner.ts`),
against the root `GateSite.cwd` already reports. The old
`endsWith('/' + declared)` was not only a respelling: it credited a declared
`tests/thing.test.ts` with a passing test from any same-tailed file anywhere
in the tree, and its exact arm could never fire, since the reporter's `name`
is absolute. The tail match was load-bearing, so this is a behavior fix.
Pinned by a new case in `tests/examples.test.ts` ("...same-tailed file
elsewhere in the tree"), measured red on the pre-fix body, green on the fix.
The entry declared no `tests[]` line, so nothing judges it — plan may want
one.

The locator literal stays, declared and cited at the site per the acceptance.
Worth plan's attention: the divergence is real, but it is the example's
*shape* that forces it. A `shellGate` cannot tell vitest where to write a
report and take the file away again, so `GateResult.details` is the chain's
only channel out of the process it spawned, and the "Told, not inferred" read
the runner's header cites applies to the example too — it simply cannot be
satisfied from engine built-ins. Two exits, neither this entry's: adopt the
runner into the example (which stops it demonstrating the built-in-only
shape), or give `shellGate` an engine-provisioned artifact path it reports,
which the chain could hand the tool as an argument. The second is an engine
surface question and would enter through the inbox, not here.

Also noted, not acted on: the block's report fixture is hand-authored and the
gate driven over it, so this family is self-agreement on the vitest payload —
for the same reason as above, the example's tests cannot drive the real
reporter the way the runner's do.
