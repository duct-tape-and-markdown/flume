# The scopeWritesToEntry arm refuses presence, which is a load break a cut must announce

Shipped: one roster in `validateNoDeadDeclarations` (src/chainLoad.ts), four
lines — entryChannelPaths (flag-armed) plus shouldRefill, shipped and
scopeWritesToEntry via a `fanoutOnly` constructor. Three Phase doc comments
shrank to refusal pointers.

Two things for the next derive.

**The scopeWritesToEntry arm keys on presence, not truth.** `entryWriteScope`
(src/paths.ts) answers `undefined` before it reads the flag when no entry is
assigned, so on a singleton the field is unread whatever its value — and
`scopeWritesToEntry: false` on a singleton is therefore refused too. That
matches the sibling arms (`shouldRefill: undefined` is the only non-declaration)
and the spec's "static deadness, never disuse" bar, since `[]` on an *armed*
entryChannelPaths is a live field with empty content, not an unreachable one.
But it is a real break for a chain that spreads one flag across both
concurrencies (`...{ scopeWritesToEntry: wantScoping }` over a phase template).
Nothing in this repo does: harness/chain.ts spreads the pair only when truthy,
and only onto build, which is fanout. Worth a section in whatever MIGRATING
page the next cut writes — v0.25.0 is tagged, so no unreleased page exists to
put it in, and the commit body is the only record carrying it.

**entryChannelPaths' doc comment had gone false, not just redundant.** It said
"Singleton ticks keep phase-wide scope and ignore this regardless" — now
unreachable: a singleton declaring entryChannelPaths is refused either by the
missing flag or, with the flag, by the new arm. Rewritten in the same commit.
Flagging the family rather than the instance: the deadness refusals are the
kind of rule whose arrival silently falsifies the "what happens instead"
sentences in the fields they close, and the sweep's expired-narration lens
reads scope-closed prose rather than prose a refusal made unreachable.
