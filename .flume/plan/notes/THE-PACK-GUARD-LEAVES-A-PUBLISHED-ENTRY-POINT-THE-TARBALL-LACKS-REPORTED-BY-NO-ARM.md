# The entry-point arm shipped; `exports` targets are the same hole, unread

Shipped: `judgePack` gains `absent` — implied positives (`stated` false) no
packed path answers — reported as "missing entry point", with the green line
stating the count (3 over the live manifest, a real `npm pack --dry-run
--json` on a built tree: non-vacuous on the live path, not just the fixture).
`empty` still filters `rule.stated`; both arms now share one `unanswered`
predicate and differ only in which side made the claim.

The false green the entry named was pinned as a positive assertion:
`packGuard.test.ts` asserted that a manifest whose tarball carried neither
entry point reports `{}` — "never claims under-inclusion" read as "claims
nothing". That block now asserts `empty: []` beside `absent: [both]`, which
is the split it was trying to state.

For plan: **`exports` is an entry point `impliedPaths` does not read.** It
reads `main` and `bin` only, and the probe it cites covers those plus the
`types`/`module` names npm does *not* pack. `exports` was never probed. Two
live cases, neither reported by any arm today: an `exports` subpath naming a
path no `files` entry covers (if npm implies it, `impliedPaths` under-reads
the published set and the path is reported as nothing; if npm does not, the
install resolves `require("pkg/sub")` to a file the tarball lacks). This
repo's own map (`.`, `./harness`) points into `dist`, so the list covers it
and nothing is wrong here now — but the guard would be green over a map that
drifted. Same shape for `types`, which the probe shows npm not packing: a
`types` outside the list ships a package with no declarations and the guard
says OK. A probe over npm 10.9.9 settles both; the arm is then one more
contributor to `impliedPaths`, no new arm needed.
