# The pack guard's npm model, and the two places the probe went past the entry

Probed npm 10.9.9 / node v22.23.5. Two refinements to the entry's model, both
in the shipped code:

1. `main` and `bin` are **not** packed whatever the list says. A `!` entry
   behind one subtracts it, while the same negation over the readme, licence,
   copying or manifest names changes nothing. So they ship as positive rules
   *prepended* to the stated list (`stated: false`), not as a widened
   `alwaysPacked`. Shrinkwrap, changelog, NOTICE, HISTORY, AUTHORS, `types`
   and `module` are packed by nothing, so none joined the set.
2. `?` is one of five expanding forms, not the only one: `[…]`, `{…,…}` and
   the five extglob openers (`? * + @ !` before `(`) all expand in npm and
   escape in `matchesAny`. All five refuse at the parse; a brace pair with no
   comma does not, because npm matches it literally too.

`packRules(listed, source)` kept its signature and took the refusal, so the
base overlay still collects it; the manifest-level parse is a new
`manifestPackRules(manifest, source)`.

Two things the next tick may want to weigh:

- **The engine's own fence has the same dialect gap.** `foreignGlobForm`
  (`src/paths.ts`) refuses a leading `!` and `{…,…}` only, so a chain
  declaring `src/*.?s` or `src/[ab].ts` in `writablePaths` still fences
  nothing silently. The npm knowledge belongs here, but the three forms
  `matchesAny` escapes are the matcher's fact, not npm's. Widening it is a
  spec call: `spec/pending.md` says "the two decidable foreign forms".
- **A `main` or `bin` file that exists and is not packed is reported by no
  arm.** `empty` is restricted to entries the list states, because
  under-inclusion is a claim about the list. A manifest publishing no main
  file is a real defect with no home in this guard.

Facts cited at each site by version. `platform-facts` has no npm-pack topic
and build may not edit it, so nothing outside this module holds them.
