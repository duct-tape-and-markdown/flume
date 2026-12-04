# Two shipped docs pages carried the same narrow claim

The entry named three files; the same narrow set stands in two `docs/`
pages the package ships (`package.json` `files` carries `docs`), so I
widened them in the same commit rather than leave a known-wrong sibling:

- `docs/LAYERS.md`, the `specLocus` field gloss ("where a `per` cite may
  point") — now names the sweep's posture pages beside it.
- `docs/INTENT.md`, *Provenance* — the gate "checks the path matches the
  consumer's declared `specLocus`"; now names the posture pages too.

`docs/CHAIN-AUTHORING.md` already stated the union under `posturePages`,
so it needed nothing.

What stays prose: five statements of the admitted set now exist beside
`admittedPaths` (`harness/citeResolver.ts`), which is the one computation.
Two are doc comments (`harness/entryExtension.ts`, `harness/gates.ts`) and
three are pages/prompt prose; none is held by a rung above prose. The
doc-comment pair could point at `admittedPaths` instead of respelling the
union — `docComments.test.ts` pins what a shipped doc comment says, but
nothing pins a *narrower* restatement of a set the program holds, and the
citation pin reads the token, never its meaning. If a decidable arm for
that class is wanted, the measurable drift is exactly this entry: four
sites claimed `specLocus` alone while the resolver admitted the union.

The sweep prompt (`harness/prompts/plan-sweep.md`) already told a tick to
file `per` the posture-page section, so before this commit the shared
discipline page contradicted the slice prompt that sends a tick to it.
