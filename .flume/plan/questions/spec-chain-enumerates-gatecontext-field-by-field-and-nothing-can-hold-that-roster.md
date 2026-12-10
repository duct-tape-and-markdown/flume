# `GateContext` gained a field; the spec section that enumerates the surface still names six

Raised from
`notes/THE-CLAIM-CHECK-READS-THE-CLAIMS-OF-THE-TREE-THE-GATE-RUNS-IN-WHICH-IS-NEVER-THE-CHECKOUT-ONE-WAS-STAKED-UNDER.md`,
the note of the build tick that shipped `checkoutRoot` (661c147b6). The
field is right; the corpus half of it is yours, and the note says so.

## What stands on this tip

- `checkoutRoot` is declared on the gate's input surface (`src/Gate.ts`),
  required and set at both gate points: the working-tree root of the
  **checkout** whose queue, claims and state root a gate judges, which is
  never the tree the gate runs in. Every per-checkout read — the entry claims
  a tick stakes, the branches it names — goes through it; an object read at a
  sha answers the same from any worktree and keeps `repoRoot`.
- `spec/chain.md`, *What a gate receives* opens "`GateContext` is the whole
  input surface" and then walks it bullet by bullet — `cwd`/`repoRoot`,
  `flumeDir`, `stateRootRel`, `baseSha`, `landedOnSha`, `assignment` — and
  names no `checkoutRoot`. Its first bullet, "`cwd` and `repoRoot` are the
  same value — the working tree the gate runs in", reads as the whole answer
  about which tree a gate addresses, which is the exact mistake the shipped
  commit fixed in `pendingGate`'s claim check.
- `docs/CHAIN-AUTHORING.md`, *What's on `ctx`* does name it, because it had
  to: `tests/examples.test.ts` pins that section against the declared field
  set as an **equality** claim, so either side moving alone reds. That pin is
  how the build tick found the gap at all.

So the two shipped rosters disagree, and the one that is current is the one a
pin holds. The stale one is `spec/`, which no phase may edit.

## Why no rung can hold the spec half

`engineering.md`, *Narration is the ladder's bottom rung* excludes it by
name: "Prose about the harness itself — a rule page, PROTOCOL, a prompt,
`spec/` — is held by its authors and is never promoted into the suite." The
three carve-outs are doc comments the declarations ship and `docs/`/README
pages stating what a shipped interface does. A field roster in `spec/chain.md`
is therefore author-held in perpetuity — a third copy of the type's field
list, behind the type and behind a pinned page.

The pin's own rationale already picks an owner: "*What's on `ctx`* is the only
standing page that tells a chain author what a gate is handed."

## The ask

**(a) Add the bullet.** One `checkoutRoot` bullet in *What a gate receives*,
in its siblings' voice: which tree it is, that per-checkout reads go through
it, that object reads at a sha keep `repoRoot`. Cheapest, restores agreement
today — and goes stale at the next field with nothing to catch it, since this
gap surfaced only because a different page's pin reded.

**(b) Let the spec rule and the page enumerate.** *What a gate receives*
keeps the rulings it is the only home for — both roots' identity at each
stage, that the state root is the primary checkout's, requiredness with no
fallback, `stateRootRel`'s alphabet — and points at the authoring page for the
roster. `spec-writing.md`, *The spec does not restate a sibling* is already
the rule for this shape ("A value another artifact owns is pointed at, never
enumerated"), and here the owner is the declaration, with a pinned reader
beside it. Cost: entries citing the section keep citing it (the heading is
untouched), but a reader who used the spec as the field list loses it, so the
pointer has to be unmissable.

**Recommendation: (b), plus (a)'s one sentence.** The roster belongs where a
pin can hold it; the *ruling* `checkoutRoot` carries — which tree a
per-checkout answer is addressed off, and that object reads are not
per-checkout — is behavior and public surface, so it is a sentence the spec
may and should state (`spec-writing.md`, *A claim names behavior, never
location*). Nothing in the corpus ranks (a) against (b), which is why this is
a question and not an entry: both satisfy every section checked, and a phase
cannot write either.

## Second, smaller ask: a lens for a per-checkout answer

The note proposes a sweep lens — **a per-checkout answer read off the tree a
gate runs in** (git's common dir, a checkout's segment, a branch name) — and
reports the audit that would justify it: every `ctx.repoRoot` in `harness/`
and `examples/` is an object read at a sha (`readFileAtRef`, `isAncestor`,
`diffNameOnly`, `checkoutAt`), all correctly keeping `repoRoot`. **Zero live instances in
`harness/` and `examples/`** — `src/` carried one, below — and the
distinction is invisible at the callsite.

A lens lives on `.claude/rules/posture-sweep.md` through `.temper/`, which no
phase writes — so it is yours either way. The trade is a page every tick loads
growing a lens with nothing to find, against leaving the family to recur and
be counted. No recommendation; the page's own note says a lens edited there is
cheap, which is the argument for adding it, and the counting rule is the
argument for waiting.

### The lens now has one instance, found without it

Amended from
`notes/THE-CHAIN-LOAD-GATE-COMPOSES-ITS-VALIDATION-ROOTS-OFF-THE-TREE-IT-RUNS-IN-SO-THE-FACTORY-IT-LOADS-IS-HANDED-A-STATE-ROOT-OUTSIDE-THE-REPO.md`
(the tick that shipped `d244391`). The "zero live instances" above has moved:
`chainLoadGate` was handing its validation load `ctx.repoRoot` where the
checkout the state root belongs to was owed, so the factory it loaded was
handed `stateRootRel: undefined` and refused by design. The sweep found it by
reading the neighborhood, not by a lens; the fix pairs `flumeDir` with
`ctx.checkoutRoot`, the address the sibling `pendingGate` already reads, and
the declared divergence above the load is gone with it.

So the trade you are ruling on has one live instance behind it, both ends
measured: the distinction stayed invisible at the callsite, and a reader of
the neighborhood caught it anyway.

The same note adds the shape under the lens, which this file carries and no
entry does: `FlumePaths.repoRoot` holds **two jobs** at a gate point — the
tree the file being loaded lives in, and the checkout the state root belongs
to. They are one tree for a tick and two for a gate, and the engine resolves
the split today only because `configDir` names the loaded file independently.
Any future caller loading a committed module off a worktree re-pairs that by
hand. Accepted as debt at the drain (one caller), so if the lens is what you
reach for, this is the shape it would read.
