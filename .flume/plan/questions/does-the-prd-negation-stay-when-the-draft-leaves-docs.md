# The PRD draft's move is unblocked — does `!docs/PRD-*.md` go with it?

`docs/PRD-dock-collapse.md` was held back on purpose: "stays for now: a
commentCitations vacuity arm pins it as the page the manifest subtracts. Filed
to the inbox so build can rework the arm. **The page moves after that**"
(`f2df13b2`, the move-to-private-context commit). That rework shipped —
`42858e50` rested the narrowness guard on the spec corpus, and the page is now
named in no test. Its only live references in the tree are the manifest glob
(`package.json:39`) and the pack guard's own comment example
(`.github/workflows/ci.yml:266`); `CHANGELOG.md:1674` names the glob as 0.10.0
history and stays either way.

So the move is the operator's to make, and this file is the handoff. One thing
rides with it that the earlier ruling did not account for.

## The manifest entry cannot stay behind

The last drain ruled "the manifest's `!docs/PRD-*.md` entry stays — a standing
fence for the next draft, not dead plumbing" (`2e009a8e`). This repo's own CI
refuses that: the npm-pack file-set guard holds every `!` entry to *both*
bars — honored in the tarball **and** non-vacuous on disk
(`.github/workflows/ci.yml:308-345`, `vacuous negation — "!" entry matches
nothing on disk`). Remove the last `docs/PRD-*.md` and leave the entry, and
the `posix` lane (job `ci`) reds on a guard, not on the engine. A standing
fence for a file that does not exist is exactly what that half was written to
refuse (`CHANGELOG.md:1680`).

The retirement is therefore one commit over two sites — `docs/PRD-dock-collapse.md`
and `package.json`'s `files` — both inside build's fence, plus the guard
comment's example glob if the entry goes.

## The one thing this tick cannot decide

The page *moves*; it does not simply die. The destination (flume-context
research/) is outside this repository, so no autonomous tick can confirm the
copy landed before deleting the only one here. That confirmation is the
operator's.

## Options

**A — the page moves and the entry goes with it.** Confirm the copy is in
flume-context, then this files as one entry: retire
`docs/PRD-dock-collapse.md`, drop `"!docs/PRD-*.md"` from `files`, and respell
the guard comment's example to a glob the manifest still states. CI's two bars
stay satisfied at every commit. Cost: the next draft dropped into `docs/`
ships in the tarball until someone re-adds the entry — which the guard will
then hold live, since the draft exists.

**B — the page stays.** Nothing changes; `docs/` keeps a dated working
document whose only consumer is the manifest entry that excludes it, and the
entry keeps the page alive to stay non-vacuous. Self-referential but green,
and it preserves the fence against an accidentally-shipped draft.

## Recommendation

**A.** The operator already decided the page moves, and its one blocker is
gone. The fence in B is not free: it costs a page in `docs/` kept solely to
keep the fence from going vacuous, which is the inverted form of the same
staleness the guard refuses. Add the entry back with the next draft, when it
has something to subtract.

Answer A and the entry is fileable as written above; answer B and this file
closes with the page and the entry both untouched.
