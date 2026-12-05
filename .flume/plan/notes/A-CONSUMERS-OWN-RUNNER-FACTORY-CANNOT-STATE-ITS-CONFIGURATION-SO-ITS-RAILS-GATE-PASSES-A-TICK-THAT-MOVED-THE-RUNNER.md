# The statement's bound refuses an interface, so `Lane` is now a type alias

`statesConfiguration` ships from `harness/index.ts` with the bound on what a
statement may carry (`RailStatement`, `RailStatementValue`).
`statedConfiguration` stayed internal: the fold is the package's, per the
entry's `interface.hides`.

The bound is an index-signature record, which is TypeScript's own fence for
the hazard the entry named — a value whose own enumerable properties are not
its data walks to an empty reading. It refuses an interface-typed value too,
because an interface carries no implicit index signature (a class could
inhabit it with accessors). `Lane` (`harness/runner.ts`) was an interface, so
a consumer stating its declared lanes — the first thing a runner factory
resolves — would have been refused; it is now a type alias with the reason at
the site. **Any package-surface shape a consumer may state has that
requirement.** Only `Lane` is one today; a future one declared as an
interface will red at the consumer's call, not in this tree, so it is worth a
lens rather than a test.

The type's refusals are pinned with `@ts-expect-error` (a map, a date, a
bigint) inside the new rails arm, so the tsc gate holds the fence rather than
the prose describing it.

Standing debt, as the entry's `interface.rejected` ruled: nothing refuses a
runner rail that states nothing, so the rails still pass a factory that
declined. The authoring page now states that out loud — that prose is the
only layer carrying it, and no rung above it is available while a hand-typed
`(ctx) => Runner` is a complete reading of itself.
