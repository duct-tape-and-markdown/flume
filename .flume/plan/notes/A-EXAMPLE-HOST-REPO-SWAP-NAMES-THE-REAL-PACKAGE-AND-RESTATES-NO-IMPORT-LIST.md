# The specifier scan is run-level, and tests/ still spells the old name

Shipped. All three examples now write `"@dtmd/flume"`, every restated import
list is gone, and the scan lives inside `tests/commentCitations.test.ts` so
the base checkout collects it (attempt 1's helper module is what went
unjudged).

Three things for the next derive:

1. `tests/examples.test.ts`'s `ENGINE` regex admits the bare `flume` and the
relative spellings of `src/index.ts`. It restates the package name, and it
restates the wrong one. An example that moved its *import statement* (not its
comment) to the scoped name would fall out of the engine classifier, and the
value-import absence verdict would have nothing to judge. Loud rather than
silent — the per-file vacuity pin reds — but the restatement is the defect
(`.claude/rules/engineering.md`, *Derived state is computed, never restated
beside its source*). The same file's inline fixture chain writes the bare
name twice. Both sit in `tests/`, outside this scan's three trees, so nothing
reds on them.

2. backlog-groomer's swap block restated a second list the entry did not
name: the runtime values destructured off `api`. It had gone stale the same
way — 4 named, 5 destructured (`namespacedJoin` missing). Dropped with the
type list; same `per`.

3. The scan cites a comment **run**'s opening line, not the specifier's own,
so a header finding reports `:1`. Exact lines need `commentLines`
(`tests/helpers/commentCitations.ts`) exported, and a test file importing a
newly-exported name cannot load against the base — the named-lines gate
reverts it `base-uncollected`, which is exactly how attempt 1 died. The
finding names the offending token instead, which is what locates it. If plan
wants exact lines, the export has to land in a commit of its own, before the
arm that uses it.
