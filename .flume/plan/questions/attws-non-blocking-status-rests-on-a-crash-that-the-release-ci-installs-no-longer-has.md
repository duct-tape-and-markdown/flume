# attw is non-blocking because of a crash, and the crash is gone

`spec/cli.md`, *Distribution* rules the attw step signal rather than a gate,
and states its reason inline:

> `attw --pack . --profile esm-only` runs in CI but is currently non-blocking
> — the pinned CLI crashes pre-analysis upstream — so it is signal, not a
> gate

`ci.yml`'s step carries the same reason at more length, naming
`@arethetypeswrong/cli@0.18.2`, `continue-on-error: true`, and the expiry in
its own words: *"Keep attw for signal when the upstream crash is fixed."* The
decision commit (522f69bab, 2026-05-16) scoped it the same way.

**That trigger has fired.** Probed on this tree (WSL2 linux, node 22,
`pnpm build` then the step's command verbatim):

```
npx --yes @arethetypeswrong/cli@latest --pack . --profile esm-only   # exit 0
```

`npm view @arethetypeswrong/cli version` → **0.18.5**. It analyzes fully — no
crash, a complete resolution table for both published subpaths, every
non-ignored cell green (`node16 (from ESM)` and `bundler` 🟢 for `"@dtmd/flume"`
and `"@dtmd/flume/harness"`); the only findings are the two the `esm-only`
profile ignores by design (`CJSResolvesToESM`, and `node10` resolution failing
for the `/harness` subpath).

So the step now runs a tool that works and discards whatever it says:
`continue-on-error: true` rests on a condition that no longer holds, and a real
exports-map regression would show as a non-green cell with the lane still
green. `engineering.md`, *Narration is the ladder's bottom rung* names this
shape — an expiry predicate whose trigger is observable now, with no actor
named to retire it.

Why this is a question and not an entry: the spec sentence rules attw "signal,
not a gate", so build cannot flip it without contradicting a standing ruling,
and the tree agrees with the spec — both disagree only with the external fact.
Which of the two moves is right is a judgment the corpus underdetermines, and
`spec/` is yours.

## Two answers, both consistent with the corpus

**(a) Restore attw as a gate.** Drop `continue-on-error: true`; the spec
sentence loses its reason clause and reads as a blocking publish-acceptance
step beside the others. Gains a check on the exports map's resolution shape
across all four resolution modes, which the consumer type-resolution gate does
not cover (that gate compiles one `nodenext` ESM consumer).

**(b) Retire the step.** The spec already names the consumer type-resolution
gate "the binding declaration-shape check", and under `esm-only` attw currently
reports nothing that gate does not. Deleting the step removes a lane
dependency on an upstream tool and the narration that explains it.

**Recommendation: (a), with the version pinned.** The step exists because the
exports map is easy to break silently (the decision commit cites two real
publish-path defects the install legs caught). But (a) as written installs
`@latest`, so a blocking step would red the lane on someone else's publish,
with nothing in this repo changed — and no rule in the corpus governs CI tool
version pinning either way (searched `.claude/rules/`, the platform-facts
skill, `spec/`, `.github/`: no ruling). Pinning `@0.18.5` with the probe above
as its cite keeps the gate's failures ours. The cost is a version that needs
bumping by hand, which is the same expiry shape one rung up — an actor named
in the pin rather than a trigger named in prose.

Either answer wants the same two edits swept with it: the spec sentence's
reason clause, and `ci.yml`'s comment, which names a version
(`@arethetypeswrong/cli@0.18.2`) the step does not install and a behavior that
release does not have (`collaboration.md`, *External facts are cited or probed,
never remembered*).

## One sub-point this probe does not settle

The note behind this drain (the build note shipped with 3c2457597, which
widened the probe to the `/harness` subpath) asked for this probe "before
anything is derived from the gap" it named: the type-resolution consumer's
tsconfig keeps `skipLibCheck: true`, so it proves each `types`
condition resolves and that every imported name exists, not the declarations'
own internals. The note placed that half with attw. **The probe does not
support that placement** — attw's problem set is resolution and module shape,
and its green table says nothing about whether a shipped `.d.ts` typechecks
internally. If the gap is real, neither answer above closes it, and the move is
a third thing (a `skipLibCheck: false` leg, or an accepted gap stated as one).
Worth your ruling in the same pass, since answer (b) would otherwise read as
closing it.
