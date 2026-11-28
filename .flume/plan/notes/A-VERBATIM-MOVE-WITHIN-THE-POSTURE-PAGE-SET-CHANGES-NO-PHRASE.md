# The move cancellation landed in `changedLines`, so the retired-claim delta inherits it

The fix is one set-wide multiset cancellation inside `changedLines`
(`harness/gitRange.ts`), not a second pass in the phrase-delta block:
`deletedLines` is that function's `-` half, so the retired-claim delta now
also declines to retire a spec claim the range moved verbatim between locus
pages. That is the same defect wearing the other delta's name and it is
strictly more correct ("lines the spec locus no longer states"), but it is
behavior this entry's acceptance never asked for and no case here pins it.
Worth an entry if plan wants it pinned.

`harness/sweepWindow.ts` needed no change: the block already hands
`changedLines` the whole touched-page union, and the deleting side of a move
is in that union because `commitsPast` reads `--name-only`.

Debt observed, out of scope: the frontier still arms **every** domain module
whenever the range touched a posture page, read off the touched-page union
alone (`frontierListing`). A range whose only posture-page edit was a
verbatim move now renders `(none)` under the phrase-delta banner while the
listing above it still arms the whole domain and says a phrase delta did it —
a rotation's worth of sweeping for a phrase nobody changed. The spec sentence
the arming follows is told as *touching* a page (`spec/harness.md`, *The
sweep procedure*: "A commit that touches a posture page puts the whole domain
in it"), so narrowing it to pages whose phrases actually changed is a ruling,
not a build call.

Cancellation is by multiset over the whole handed set, within a page as well
as across pages, and pairs blank lines like any other text. `git diff -M` was
rejected per the entry note: it pairs whole files, so a page split reports as
changed throughout.
