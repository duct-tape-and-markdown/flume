# A namespaced path could be a type instead of a 963-line source scan (operator session)

`tests/helpers/namespacedFsScan.ts` (963 lines) holds win32's total-path rule
(`platform-facts.md`, *Windows MAX_PATH (~260 chars) breaks fs calls with no
long component*). It reads every module's fs calls, keeps a per-symbol table
of which arguments are paths and who folds them (`PATH_CONTRACTS`), and
follows folds out through `realpath` and `mkdtemp`. It has to, because
`toNamespacedPath` is identity on posix and no behavior test here can see a
missed fold. It also went blind once: the `.js` to `.ts` specifier change
stopped it matching, and only the Baton vacuity pin caught that.

Proposed shape: `namespacedJoin` and the bare `toNamespacedPath` fold return
a branded `NamespacedPath`, and the engine reaches fs through one thin module
whose functions take `NamespacedPath`. A missed fold is then a tsc error at
the call site, a rung above the scan (`engineering.md`, *Narration is the
ladder's bottom rung*), and the contract table becomes those signatures.
The 95 `namespacedJoin` and 28 `toNamespacedPath` sites are typed once.

Strongest objection: the brand holds only for calls that go through the
wrapper module. A direct `node:fs` import bypasses it, so a much smaller
guard (no `node:fs` import outside the wrapper) still has to stay. The
change is also wide (src/, harness/, examples/). Not measured: the scan's
share of default-lane time.

This is a proposal, not a defect. Nothing is wrong today.
