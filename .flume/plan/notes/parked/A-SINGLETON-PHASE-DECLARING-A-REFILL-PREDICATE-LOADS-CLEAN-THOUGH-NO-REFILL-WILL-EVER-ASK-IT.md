# Already shipped: the refill row landed with the predicate itself

Parked — the premise is contradicted by the tree. A singleton phase
declaring `shouldRefill` does not load clean at this tick's base
(b284d058a); it is refused.

Where: `validateNoDeadDeclarations` (`src/chainLoad.ts`) carries the row
as a second arm beside the `entryChannelPaths`/`scopeWritesToEntry` one,
keyed on `phase.concurrency !== "fanout"`, and its refusal names the
phase, says the predicate governs nothing there, and names both exits
(set `concurrency: "fanout"`, or remove the field). The module doc
comment above it states the reason and cites `spec/worktrees.md`,
*A refill asks the chain*. Both acceptance arms have tests, in
`tests/Dispatcher.test.ts` rather than the predicted
`tests/chain.test.ts`, under the dead-declaration describe:

- "refuses shouldRefill declared on a singleton phase, naming the field"
- "loads shouldRefill on a fanout phase, which is where a refill read
  asks it"

Both green at the base — verified by running them.

Why it happened: da9317d41 ("ask the chain at a wave's refill boundary")
introduced `Phase.shouldRefill` and added this row in the same commit,
which is the engine-boundary-correct shape — a field and the refusal of
its dead spelling ship together, so the field never exists in a release
where it can be declared somewhere nothing asks it. This entry was
derived from the spec bullet on the assumption the row trailed the field.

For plan: retire the entry. Nothing is owed. If a check is wanted on the
general shape — that every optional `Phase` field consulted under one
concurrency only has a row in the walk — that is a new entry against
`spec/chain.md`, *A dead declaration is refused at load*, not this one;
today the walk's two rows are hand-listed and a third field would be
added by the same discipline the section describes rather than by
anything mechanical.
