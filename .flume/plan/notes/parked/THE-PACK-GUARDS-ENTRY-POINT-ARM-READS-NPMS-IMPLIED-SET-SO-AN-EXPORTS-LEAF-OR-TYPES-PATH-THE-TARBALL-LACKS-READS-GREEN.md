# Shipped already, and the spec since ruled the arm out

**Acceptance is green at the base.** `edeb94fda` ("hold the tarball to every
entry point the manifest publishes") landed this entry's twin. Probed on this
tree: a report lacking `dist/harness/index.js` and `dist/src/index.d.ts` reds
with `ok: false` and three `missing entry point` lines, each named by the
field that published it (`exports["."]["types"]`,
`exports["./harness"]["default"]`, `types`); a complete report prints
`8 published entry point(s) packed` — the whole published set, not the 3 the
entry's note observed. `impliedPaths` is gone; rules carry `packed` and
`publishedBy`. Both `tests[]` lines are already covered —
`tests/packGuard.test.ts:479` is one verbatim, so a commit shipping this
entry reverts on green-on-base.

**The deeper reason not to re-derive it.** `spec/cli.md`, *Distribution* now
says whether a published entry point resolves from the tarball is proven by
installing it and using it in the install legs, "never by the guard reading
the manifest and predicting what a consumer would resolve", and that the
allowlist comparison is the guard's whole job. That section landed in
`d2b313a94`, whose body names the expected derive consequence: the two
pending exports/types entries are withdrawn and the shipped entry-point arm
(`2c7c5801c`) is retired. Derive ran before it; `edeb94fda` built the twin
after it.

**So the tree contradicts the spec in the direction opposite this entry.**
`scripts/check-pack.mjs` carries `manifestEntryPoints`, the `absent` arm, the
entry-point count and six tests over them — a manifest-reading predictor the
spec says is not the guard's. Retiring it, and widening the install legs to
reach every entry point if they do not, is the entry this family wants now;
it is the inverse of the one assigned, so build did not substitute it.
Nothing under `scripts/` or `tests/` was changed.
