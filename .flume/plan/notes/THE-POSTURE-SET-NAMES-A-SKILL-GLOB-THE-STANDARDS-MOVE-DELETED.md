# The expiry fired cleanly; an unmatched posture glob is silent

Shipped: `posturePages` names the two rule pages only; the comment keeping
`.claude/skills/engineering/*.md` for move-pairing went with it.

Retire condition verified: `.claude/skills/engineering/` was deleted by
faed512b0 (temper 0.0.33 upgrade), and `git merge-base --is-ancestor`
confirms that is an ancestor of `sweptThrough` (f22c1d883). The range the
glob was kept to pair no longer spans the move.

Acceptance: `flume render plan-sweep` is byte-identical before and after
(27048 bytes, `diff` clean), both showing `0 posture page(s) touched in the
same range`. What that does not prove: the range past `sweptThrough` touches
no posture page at all, so the delta is empty either way. The render answers
the acceptance as written but could not have distinguished a glob that still
mattered; the ancestry check is what carries that.

`grep` over `*.ts`/`*.md`/`*.json` (minus node_modules and the queue) finds
no surviving `skills/engineering` reference in the tree.

For plan: a posture glob matching nothing is silent. The declaration carried
one from faed512b0 until now and nothing said so — no gate, no tsc, not the
renderer. The entry ruled out a pin because it would have refused the commit
that deliberately kept this glob; true of a pin that refuses. A check that
*reports* an unmatched posture glob, or one a declaration opts out of by
naming the expiry, makes the expiry visible without blocking the deliberate
case. I did not build it: the entry named no test, and the knob is a
chain-surface design decision rather than a declaration edit.
