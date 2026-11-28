# The stamp seam is closed; the family around it reads bounded

Shipped as planned: `STAMP_TERMINATOR` (`src/worktrees.ts`) is the one byte
`stampWorktree` appends and the one `stampVerdict` takes back off, so a state
root carrying fringe whitespace stamps and reads back as itself. Both new
cases red on the pre-fix reader: the sweep case destroyed the neighbour's
live tree, the provisioning case refused its own residue naming the trimmed
root.

Two things the next plan tick may want:

- **The fringe family looks closed, not open.** The stamp was the last
  whole-file single-value channel in `src/` whose reader trimmed more than
  its writer wrote. `parsePidClaim`'s `rootLine.trim()` (`src/pidClaim.ts`)
  still trims, but `renderPidClaim` now refuses a root `blockLineHolds`
  rejects (3af687d0), so no fringed root reaches that reader — the trim is
  vacuous rather than lossy. Every other `.trim()` in `src/` and `harness/`
  is over process output or a rendered line, where trimming is the contract.
  No entry filed; naming it here so the family is not re-derived.
- **Both new cases declare their state roots without creating them.** The
  subject is path identity between two spellings, which `canonicalDir`
  answers off the names when neither resolves, and that keeps the cases
  host-neutral: materializing a trailing-space directory would make the
  filesystem's own name handling part of the subject, and a win32 lane could
  then read the two roots as one directory. If a future entry wants the
  on-disk variant, it is a posix-gated case, not a default-lane one.

Nothing parked, nothing left over.
