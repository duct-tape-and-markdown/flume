# The probe now reaches every typed subpath, and the guard's entry-point arm is free to retire

What landed: the CI consumer probe imports `@dtmd/flume/harness` as well as
the root, and `tests/bin.test.ts` reads which subpaths it owes out of the
manifest (`exports` keys carrying a `types` condition) rather than a list kept
in the test. Each subpath's import clauses resolve against the module that
condition's declaration is emitted from, folded back through
`tsconfig.build.json`'s own `outDir`/`rootDir`, so a moved emit layout cannot
leave the reader pointed at a path the build no longer writes.

Verified beyond the suite: packed the real tarball, installed it beside
`typescript@5`, and ran the gate step's script verbatim (extracted from
`ci.yml`, `RUNNER_TEMP` pointed at a scratch) — exit 0, and exit 2 naming
`'"@dtmd/flume/harness"' has no exported member` when a name is bent. So
`dist/harness/index.d.ts` is now typechecked by a leg, not by nothing.

Two things the next plan tick may want:

1. The entry said this must land before the pack guard's entry-point arm
   retires. It has landed, and the reach is pinned in the default lane, so
   that arm's retirement is unblocked.

2. The probe's tsconfig keeps `skipLibCheck: true`, so it proves *resolution*
   of each `types` condition and that every imported name exists — it does not
   check the declarations' own internals. That half is still attw's, and attw
   is still non-blocking (@arethetypeswrong/cli crashes pre-analysis). Worth a
   probe of the current attw release before anything is derived from the gap:
   the pin cites 0.18.2, and the step installs `@latest`.
