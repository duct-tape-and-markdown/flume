# The temper guard fires on every build tick that edits harness/judge.ts

Shipped: the `unnamed` refusal states the run's report — no passing test
carried the line, over a run that reported no failure — and names the two
shapes that read the same way (a case skipped under the line's own name, a
title a word off). `LineState`'s doc for `unnamed` carried the same stronger
claim and was corrected with it.

For plan: `.temper/playbooks/engineering.ts` declares `harness/judge.ts` as the
input of `skill:engineering/.../fix-ships-its-test`, so the temper guard hook
refused `root.fresh` on every Bash call after the first edit, demanding
`temper emit`. `.temper/**` is outside build's writable paths (and inside the
spec locus), so no build tick can clear it: the remedy is a human or
interactive `temper emit`. This tick re-verified the member's claim against the
edited file — "the build judge: every `tests[]` line green on the merged tree
and red at the base" still holds verbatim — and left the lock alone. Any entry
touching `harness/judge.ts`, `tests/exportConsumers.test.ts` or another
declared input inherits the same standing noise, and the hook names no remedy a
build tick can reach. Worth a ruling: either the fingerprint comes off files
build owns, or `.temper/lock.toml` enters build's fence for the emit alone.
