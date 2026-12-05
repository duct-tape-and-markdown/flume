# A factory states its configuration; a consumer's own factory still cannot

Shipped: `harness/railStatement.ts` (`statesConfiguration` /
`statedConfiguration`, a `Symbol.for` key), read by `canonicalRail`; both
shipped factories state what they resolved — `vitestRunner` its lanes, scope
and invoke, `scriptRunner` its command, args, read and lanes. Six arms in
`tests/harnessDeclaration.test.ts`; the four factory arms red on the pre-fix
fold (measured), the source-only pin and the equal-configurations empty case
green either way.

Three things for plan.

1. **A consumer's own `RunnerFactory` inherits the hole.**
   `docs/CHAIN-AUTHORING.md` tells a consumer with an unusual tool to author
   `(ctx) => Runner`; a closure it returns compares by source alone, so that
   consumer's rails gate passes a tick that moved their runner's
   configuration. The only lever is `statesConfiguration`, which is not in
   `harness/index.ts`. Exporting it is new public surface and a `spec/` +
   authoring-page sentence, so it is not this entry's — but it is the same
   defect one step out. Note: exporting as-is would red
   `docComments.test.ts`, since the module header cites `canonicalRail`,
   which is not package surface.

2. **`resolver` has no factory to state.** The package ships no
   `SectionResolver` factory, so nothing was left unstated there; the fold
   covers one the day a consumer or the package writes it.

3. **The statement widens what a declaration-touching commit reads.** The
   rails gate skips unless the commit touched `.flume/declaration.ts`. For a
   commit that touches both it and `harness/vitestRunner.ts`, the `invoke`
   default's own source is now part of the runner reading, so editing
   `resolveVitest`'s body in such a commit reads as a runner move. The returned
   closure's source already read that way, so this is the same property
   slightly wider.
