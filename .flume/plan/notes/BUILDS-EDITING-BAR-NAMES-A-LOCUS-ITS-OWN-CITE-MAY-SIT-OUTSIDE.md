# The cite locus now has one spelling, and this repo cannot see the difference

Landed: `admittedPaths` in `harness/citeResolver.ts` is the union both sides
read — the locus check calls it, and `sharedPromptArgs` renders `CITE_LOCUS`
off it (`harness/prompts.ts`). `build.md` and `plan-inbox.md` name that set;
`plan-derive.md` keeps `SPEC_LOCUS`, since its window is drawn from the locus
field alone (`harness/deriveWindow.ts`).

Two things worth knowing next tick.

**This repo's declaration renders both sets identically.** `specLocus` carries
`.claude/rules/**`, which globs both declared posture pages, so neither prompt
changed a byte in a flume tick and no case built on this repo's declaration
could have gone red. The three cases use a declaration with the posture pages
outside the locus — the shape `tests/harnessBuildArgs.test.ts` already tests
the gate side on. A finding about a prompt naming a declared set is invisible
to the chain that ships it whenever the chain's own values make two readings
agree; the case has to carry the diverging declaration itself.

**`plan-sweep.md` needed no change and holds no copy.** Its filing bar names
the posture-page section that owns a finding rather than a rendered glob set,
so it is the one slice prompt with no locus arg to get wrong. Nothing else in
the tree renders `SPEC_LOCUS`.

One seam the entry did not name: the refusal message in `outsideLocus` still
spells the two halves separately, on purpose — it tells a plan tick which list
the cite missed, which the union alone cannot say.
