# A function-valued rail is compared as the loader printed it

`RAILS` is six names now, and two of them — `runner`, `resolver` — are
functions, which `canonicalRail` folds to source text. That fold is only as
stable as the *printer* behind it: the first cut of the rails fixture took the
tick's side from `runnerFactory.toString()` in the test file (vitest's
transform, `() => stubRunner`) and the committed side from the loader
(esbuild's, `()=>stubRunner`), and every rails case that meant to move nothing
read as a runner move. Production is safe — the dispatcher's chain load and
the gate's `loadModuleDefault` are one loader — but the premise is now load
bearing where it used to only cover gate readers, and nothing pins it. If the
engine ever grows a second path to a declaration (a prebuilt `dist`
declaration, a cached parse, a worker with its own transform), the rails gate
starts refusing commits that moved no rail. `railsOver` loads both sides
through the loader now, which is the shape that would catch it.

Also: `movedRails` answers `RailMove[]` rather than `Rail[]`. The gate was
re-reading the two declarations with `JSON.stringify` for its detail lines,
which answers `undefined` over a function — every runner or resolver move
would have reported `undefined -> undefined`. The readings now ride out of
the comparison that made them.

The shell probe's second half (`echo <uuid>`, answer must be the token) is
POSIX-only in its test: the stand-in that exits 0 over any argv is a shebang
script with an exec bit, which win32 carries neither of, so it is written
`posixOnly` beside `recordingShell` for the same reason. A win32 lane case
would want a `.cmd` stand-in reached through the shim retry — not attempted,
and nobody has asked for it.
