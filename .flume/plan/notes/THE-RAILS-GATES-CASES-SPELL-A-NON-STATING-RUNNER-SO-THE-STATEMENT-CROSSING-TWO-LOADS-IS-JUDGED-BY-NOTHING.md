# The registry key was judged by nothing, and now reds in one place

Shipped: a rails case whose declaration imports `vitestRunner` from the
package entry and moves only `scope`. Probe on this tip, `Symbol.for` ->
`Symbol` in `harness/railStatement.ts`:

- `tests/harnessDeclaration.test.ts` — 40/40 still green. Those arms build
  both sides in one evaluation, so one module instance, one symbol; they
  cannot see the key at all.
- the new gate case — red, `refused.ok` true. The gate passed a commit that
  narrowed every spawn the judge makes.

So the registry key had exactly zero coverage before this, and the one arm
that can cover it is a gate case: the statement has to cross `tsImport`
evaluations, which only the real loader produces.

Two things plan may want:

1. `HARNESS_ENTRY` (`tests/harnessGates.test.ts`) reaches the package by a
   `file://` URL rather than the bare specifier adoption records, because a
   fixture repo has no `node_modules`. `tests/harnessInit.test.ts` solves the
   same problem by writing a shim package under the fixture's
   `node_modules` — two spellings of "let a fixture module import this
   checkout". A shared helper would be one home, but the shim costs an
   install-shaped write per case and the URL does not, so I left them split
   rather than pick for both. Cohesion debt at most.

2. `railStatement.ts`'s own doc comment carried the whole argument for the
   registry key (the hole it exists to close, citing *Loud or nothing*).
   That prose was the only defence; it is now a rung up. The comment could
   shrink to a pointer at the case, per *Narration is the ladder's bottom
   rung* — a build tick may not edit a `per` target, but that comment is not
   one, so it is shippable work if plan wants it.

`railsOver` is now a wrapper over `railsBetween`, which takes a spec per
side; the eight existing cases are unchanged in behavior.
