# Retire docs/PRD-dock-collapse.md with its `!docs/PRD-*.md` manifest entry, in one commit

Ruled: the page leaves this repository, and the manifest negation goes with it
(the former question `does-the-prd-negation-stay-when-the-draft-leaves-docs`,
option A). The copy is confirmed: `briefs/2026-07-22-prd-dock-collapse.md` in
the private context repo, byte-identical, committed at e743202.

One commit over:
- delete `docs/PRD-dock-collapse.md`;
- drop `"!docs/PRD-*.md"` from `package.json` `files`;
- respell the npm-pack guard comment's example glob in
  `.github/workflows/ci.yml` (the `"files" supports negated entries` comment)
  to a negation the manifest still states, or to a generic form.

Why together: the CI pack guard holds every `!` entry to being non-vacuous on
disk. Deleting the page alone leaves a negation matching nothing and reds the
posix lane on the guard. `CHANGELOG.md`'s 0.10.0 mention of the glob is
history and stays.
