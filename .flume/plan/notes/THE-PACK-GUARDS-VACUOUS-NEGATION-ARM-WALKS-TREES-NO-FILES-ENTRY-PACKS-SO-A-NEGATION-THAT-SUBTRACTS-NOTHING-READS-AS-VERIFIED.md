# The vacuous arm now reads the positive entries' candidates, and the prune is root-only

Shipped in `scripts/check-pack.mjs`: the vacuous arm draws candidates from
the *positive* entries' globless prefixes, keeps only paths a positive entry
reaches, and drops npm's always-packed names (a `!README.md` subtracts
nothing — the probe `alwaysPacked` cites). `listUnderRoot` prunes the trees
npm packs nothing out of, and the walk runs only where a negation exists, so
the live manifest (no `!` entry) pays for no disk read.

**The acceptance's "never node_modules" needed narrowing.** Probed npm 10.9.9
/ node v22.23.5 over a list naming `node_modules`, `.git`, `sub` and a
rootward wildcard: npm packs nothing under the *root* `node_modules` and
nothing under a `.git` at either depth, but it does pack
`sub/node_modules/z.js`. So pruning the name at any depth would have reported
a negation over a nested `node_modules` vacuous while npm honored it. The
prune is `node_modules` at the root plus `.git` anywhere, cited at the site,
and the fixture carries `dist/node_modules/nested.js` to pin that the walk
still descends that one.

**Divergence worth a ruling, not shipped here.** A rootward positive entry
(`*.md`, or anything whose prefix is `""`) still walks the whole checkout
minus those two trees. `tests/helpers/packedPages.ts` refuses that spelling
instead (*Loud or nothing*), so the two readers of the same `files` semantics
answer a boundaryless entry differently. The acceptance named pruning rather
than refusal, so this tick pruned; if the refusal is the right bar, it wants
one home in `check-pack.mjs` and `packedPages.ts` reading it. Inert today:
every live entry is a directory or a root file.

CI already immunizes the real guard against the `prepack` banner corrupting
`npm pack --json` (`--ignore-scripts`, documented at the step) — ran the guard
by hand over a cleaned live report: green, 591 files, 0 negations.
