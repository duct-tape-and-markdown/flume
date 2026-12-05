# The fence refuses two expanding glob forms; its own invariant covers five

`spec/pending.md`, *The entry-scoped write guard is opt-in, and off by
default* rules the matcher and the refusal in one bullet: path matching is
`matchesAny` (regex specials escaped, `*` and `**` the only wildcards), and
"A glob that opens with `!`, or holds a `{…,…}` alternation, means a negation
or a set in most dialects and a literal in this one, so chain load refuses it
in a phase's `writablePaths` or channel paths, naming the glob and the
dialect; **a fence never carries a pattern that silently matches nothing.**"

The enumeration and the invariant disagree, and the engine implements the
enumeration. `foreignGlobForm` (`src/paths.ts`) refuses a leading `!` and a
`{…,…}` carrying a comma. Three further forms expand in the dialects a chain
author reaches for and escape to literals here: `?`, a `[…]` class, and the
five extglob openers (`?(`, `*(`, `+(`, `@(`, `!(`). A chain declaring
`writablePaths: ["src/*.?s"]` or `["src/[ab].ts"]` loads green and fences
nothing it meant to — every path the author believed fenced is fenced by a
different glob or by none, which is the silence the invariant promises
against.

Measured, not assumed: those same three forms were probed against npm's
matcher at `npm 10.9.9 / node v22.23.5` and all expand there
(`scripts/check-pack.mjs`, `manifestPackRules`'s doc comment), and that
reader refuses all five rather than matching them literally. So the tree
already holds two readers of one hazard answering it differently.

**Why this is a question and not an entry.** Widening the engine's refusal
set makes the spec bullet's enumeration stale, and `spec/` is yours;
narrowing the invariant's wording is the same edit from the other end. Both
answers are consistent with everything checked, so which half is the defect
is the call to make.

- **(a) Widen the engine to the five decidable expanding forms**, and restate
  the bullet as the invariant with the forms as its instances. `?` and `[…]`
  are decidable by exactly the test the site already applies — an expansion
  operator in every dialect that spells it — while the undecidable cases the
  comment fences out (a `!` off the front, a brace pair with no comma) stay
  out. `foreignGlobRefusal` already names the glob and the dialect, so each
  form costs a form/dialect pair and nothing else. Cost: a chain whose real
  path spells a `?` or a `[` can no longer declare it — the same cost the
  `{…,…}` refusal already charges — and the engine refuses three more
  spellings than its matcher reads, which `engine-boundary.md`, *Told, not
  inferred* is the fence against, though a refusal is loud rather than an
  inference.
- **(b) Keep two, and narrow the invariant** to the two spellings, stating
  the condition under which a third joins it (a form measured on a real
  chain's declaration). Cost: `src/*.?s` keeps loading green and fencing
  nothing.

**Recommendation: (a).** The invariant is the ruling and the enumeration is
its instance list; the doc comment's own limit is decidability, and all three
further forms clear it. On (a) the engine change is an entry filable against
this section once the bullet reads that way; on (b) there is nothing to file
and this file is deleted by the drain that reads your ruling.

Checked: the whole `spec/pending.md` bullet; `src/paths.ts`
(`foreignGlobForm`, `foreignGlobRefusal`, and the *Told, not inferred*
argument at the site); `tests/paths.test.ts`'s two-spelling block;
`scripts/check-pack.mjs`'s npm-dialect probe; and `git log` over every
`plan:` body, which carries no prior ruling on widening the set.

Raised from `notes/THE-PACK-GUARDS-MODEL-OF-WHAT-NPM-PACKS-IS-HAND-AUTHORED-AND-A-PROBE-CONTRADICTS-TWO-OF-ITS-CLAIMS.md`.
