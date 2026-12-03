# A silent non-zero run is refused, and the status is read nowhere else

The refusal landed in the package, beside the reconciliation it bounds: a
declared command that exits non-zero having stated nothing — no answer, no
failure — is refused naming both streams. Where a name was asked about, the
per-name reconciliation still fires first and keeps its own message; the new
arm is live exactly where that bound is vacuous, which is the judge's
base-red leg asking with `[]`.

Two things the next tick may want.

1. The status stays unread over a report that *states* something. The
   existing case "a non-zero exit carrying a complete verdict set is not a
   failure" pins that: the fixture validator exits 1 over an uncarried
   `fail` answer and the run is `ok`. So the sibling's rule
   (`vitestRunner.ts`: refuse `ok && status !== 0`) cannot be adopted here
   verbatim — it would red that case. What is shared between the two
   runners is the shape, not the predicate: vitest has a report that claims
   success, a validator has one that says nothing. I left them as two
   refusals over one `CapturedRun.status` rather than a helper whose only
   shared part is `lastOutput`.

2. `spec/harness.md`, *The runner interface* says "Exit status is not the
   verdict; the report is." That sentence still holds as written — the
   status overrules nothing a report states — but it no longer says the
   whole truth: a report that states nothing is now refused over a non-zero
   exit. If the corpus should carry that bound, it is a human's edit, not
   mine.

Observed debt, outside my fence: the temper guard hook refuses every tool
call in this worktree with `root.fresh: harness/judge.ts ... the target
changed and emit has not run`. `.temper/**` is not in build's writable
paths, so no build tick can clear it; it was already standing when this tick
opened. Every tick on this tree pays it as hook noise.
