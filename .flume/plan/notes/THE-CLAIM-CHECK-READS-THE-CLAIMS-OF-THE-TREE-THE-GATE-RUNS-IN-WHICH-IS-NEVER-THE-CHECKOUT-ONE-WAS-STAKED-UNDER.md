# A gate is told its checkout, and the spec page does not say so

Shipped as the entry's interface states it: `GateSite.checkoutRoot`, set at
both gate points, and the claim check addressed off it.

**The spec underdescribes the surface now.** `spec/chain.md`, *What a gate
receives* enumerates `GateContext` field by field and names no
`checkoutRoot`. `docs/CHAIN-AUTHORING.md`, *What's on `ctx`* does — its walk
pin reds otherwise, which is how I found the gap — so the page and the spec
disagree, and the page's old claim "No field reaches the primary checkout"
was false the moment this landed (I restated it as the trunk-tree claim it
was for). A human-directed spec edit is the remedy; build cannot write it.

**Field reading.** `harness/gates.ts` gives every producer slice a second
`pendingGate` at `afterMerge` — the claim check's placement — so until this
commit no `plan:` commit on this repo could ever be refused for a claimed
entry: the walk ran against the merge candidate's own checkout segment,
which nothing ever stakes under. The two standing cases passed because their
fixture gated from the root it staked in.

**A lens worth the sweep.** *A per-checkout answer read off the tree a gate
runs in* — git's common dir, a checkout's segment, a branch name — is the
family this was one of. I audited every `ctx.repoRoot` in `harness/` and
`examples/`: all are `readFileAtRef`, `isAncestor`, `diffNameOnly` or a
`checkoutAt`, i.e. object reads at a sha, which answer the same from any
worktree and correctly keep `repoRoot`. So no second instance today, but the
distinction is invisible at the callsite and the next one will look exactly
like these.

`src/tickAttempt.ts`'s `AttemptContext` gained `repoRoot` to carry it; the
merge leg already had `leg.repoRoot`.
