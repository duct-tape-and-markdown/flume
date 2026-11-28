# The git-subcommand scan reads 45 invocations across three modules

Shipped as named: `tests/helpers/gitSubcommands.ts` plus
`tests/gitSubcommands.test.ts`. Four things the next plan tick may want.

**The scan is now the inventory.** 45 invocations, three modules
(`src/git.ts`, `harness/gitRange.ts`, `harness/ci.ts`). It found a door call
site my grep had missed — `ls-files`, `harness/gitRange.ts` — which is the
argument for reading every subcommand rather than grepping for one.

**Three spellings, not two.** Beside the shared door and the direct capture
the entry named, a command argument spelling the whole command line
(`execSync("git push --tags")`). No module spells one today, but keying on an
exact `"git"` literal alone would miss it silently — the hole the pin exists
to close. Its own fixture case rides the same scan.

**Domain is `src/` + `harness/` only.** `examples/` spells `git add` and `git
commit` and `scripts/` spells `git init`; both are out on purpose — a
consumer chain's operations and a release step's, neither something a tick
runs. The pages' claim is about the engine. If a later ruling widens it, the
domain is one constant.

**Two debts, neither filed.**

1. The scanner spells `enclosingFunction`, `functionName` and the
   scopeless local-initializer walk a second time beside
   `tests/helpers/spawnCaps.ts`. Two modules is under the bar in
   `engineering.md`, *A module is one job*; a third scanner at that tier
   makes it a move into `tests/helpers/repoProgram.ts`, which already owns
   the parse and the fold.
2. The scan carries git's global-option grammar as two literal sets
   (value-taking against valueless) — embedded provider knowledge by the
   sweep's lens, and no surface owns it. It is load-bearing: `-c` takes the
   next word, so without it every invocation through the harness's door
   resolves to `core.quotePath=false`. An unknown `-`-leading word refuses
   rather than guesses, so the sets can only be incomplete loudly.
