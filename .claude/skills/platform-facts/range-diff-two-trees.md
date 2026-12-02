<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A range diff compares two trees, so a path born and died inside the span is named by neither

`git diff --name-only <base> <head>` compares the two end trees, not the
commits between them: a path an earlier commit in the span created and a later
one deleted is absent from both trees and never listed, and `--diff-filter=d`
over a range can only drop a path the base already held — "deleted since the
base", never "deleted by the span". `git log --pretty=format: --name-only
<base>..<head>` does name it, because it unions each commit's own diff, but the
path has no post-image at `<head>`, so the wider listing buys a caller reading
content at `<head>` nothing. Over a single commit none of this arises. So a snapshot or digest of a span covers
the files its head still holds, and a fixture exercising the deleted-path arm
commits the doomed path before the span, or the range never names it and the
case is vacuous. The fact expires when `git diff` stops being a two-tree
comparison.

**Source:** Measured, git 2.43 on linux, a two-commit span.
