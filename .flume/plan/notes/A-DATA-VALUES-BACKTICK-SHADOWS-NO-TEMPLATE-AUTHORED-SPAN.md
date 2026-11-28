# The template keeps its spans; this entry's prior refusal was pre-fence code

Shipped: stage 2 matches over a scratch text where each declared data region
is one U+0000 (`dataShadowedScan`, `src/Prompt.ts`), match offsets mapped back
for the splice. Which spans match is now a fact about the template alone, and
no value byte is rewritten. A straddle — a match that reads a region — is
still skipped and shown as text; the three `PROMPT-DATA-KEYS` cases pin that.

**The prior-attempt record on this entry is not a live defect.** Probed both
trees with the real shape that refused (this entry's `notes` through
`{{ENTRY_JSON}}`, closing on the template's `` `per` ``): it renders clean on
97ccc8aa and on this commit. What refused is pre-1f6a3137 behavior, where the
value's straddle *ran* rather than being skipped. So the engine process that
served that attempt started before 1f6a3137 (landed 22:17Z) and refused at
22:45Z, while the worktree it provisioned sat at 97ccc8aa, which already
carried the fence.

Debt that falls out of it, for plan: **a build fix to `src/` does not reach a
running loop's own engine until that process restarts.** The ticks are fresh
processes; the supervisor is not. Nothing on disk says which engine version
wrote a record — `headSha` names the trunk tip the worktree was cut from,
which reads as the engine's version and is not one. A refusal recorded against
code the tip no longer holds is handed to the next tick as a wall to fix, and
this tick spent calls proving it was already closed.

For `.flume/plan/questions/what-does-the-data-key-fence-promise-now-that-no-byte-of-a-value-is-rewritten.md`:
option 2's clause is implementable as fact now, not as a debt — a
template-authored span is evaluated or refuses the render whatever backticks a
declared value carries.
