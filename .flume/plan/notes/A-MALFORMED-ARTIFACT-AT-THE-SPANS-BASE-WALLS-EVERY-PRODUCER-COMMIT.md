# A malformed base artifact is a named verdict now, not a throw

Shipped: one `decode` helper in `harness/gates.ts`, and the three base reads
the entry named go through it. Goal-rank and slice-state land the commit and
state the unjudged leg on `verdict: "base-unreadable"` (one constant, shared);
new-blocker grants no edge its standing over a base it could not read, so
every edge is judged, and the base file is named in whichever verdict it
reaches.

Two commit-side reads moved with the same change, both still `ok: false` and
now naming the path instead of throwing a bare `SyntaxError`:
`newBlockerGate`'s own listing — with a lenient decoder beneath it, a file
that did not decode would have read as "this queue states no edge", a vacuity
hole the throw had been covering — and `sliceStateGate`'s commit-side state.

Debt left standing: `perGate` still parses the **commit's** listing raw
(`harness/gates.ts`, the `queue.files` map). Commit-side, so the pending gate
ahead of it refuses first and a throw there reverts a commit the producer can
repair on its next tick — no wall, which is why I left it. What it costs is
the verdict's English: an unnamed `SyntaxError` where every sibling now names
a file. One entry would close it beside the other two commit-side arms.

Observed on the way: `readQueueAtRef` reports a blob git will not produce as
`raw: ""` (`src/pendingLedger.ts`), so an empty entry file at the base hit the
same throw as a conflict marker. Covered by the same guard; no separate case.

One consequence for plan: both queue gates read the base
all-or-nothing, matching `parsePendingQueue`'s own posture over a directory
one of whose files did not resolve. So a base carrying one unreadable file
*and* a standing dangling edge now refuses the producer's commit — repairable
in the commit's own queue (drop or file the blocker), never by hand edit, so
the ruling holds; the refusal names the base file, since the edge it reports
is one the commit did not write.
