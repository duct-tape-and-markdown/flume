# The gate names the bound in words; the window names the sha

Shipped as the entry states: `judgeCursorMove` (`harness/gates.ts`) reads the
move as forward / repair / refused, and `mergeBaseWithTip`
(`harness/gitRange.ts`) gives the window the sha.

Three things the next tick may want to rule on.

**The gate's refusal cannot name the merge-base sha.** `gates.ts` promises to
spawn no process, and `GateEngine.git` carries `readFileAtRef`, `isAncestor`
and `statusRecords` only, so the clause names the bound by its two ends
("the bound is the merge-base of <before> and <commit>") rather than by value.
The decidable half is exact — a value an ancestor of both ends is an ancestor
of their base, two probes — but a tick reading the refusal alone still has to
ask git for the sha. Putting it on the verdict means a merge-base reader on
the engine's git surface (`src/git.ts`, `FlumeApi`, `GateEngine`): new engine
surface for a gate's message, which is plan's call, not a build's.

**No merge-base needs no arm of its own.** Nothing is an ancestor of two
unrelated roots, so both probes fail and the gate refuses every value by
construction. The acceptance's "admits none" therefore has no gate test
behind it — it is pinned at the window, where the refusal says an operator
must set the cursor.

**Two standing window tests changed their sha totals.** The repair now names
a second sha, so `shasNamed` in "a sweep window whose cursor is on no line
the tip reaches refuses rather than naming a stamp" and in the
retired-claim case grew by the merge-base. In the retired-claim fixture that
base *is* the stamp's own value, which reads oddly in the assertion and is a
property of the fork, not of the refusal; the comment says so.
