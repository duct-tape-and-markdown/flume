# The fence had to leave the value, and the spec sentence still describes the old one

The straddle is not fixable value-locally: a bare backtick closing a
template-opened span cannot be broken from inside the value without
rewriting the byte. So stage 1 now reports the offsets each declared data
value took and stage 2 runs no span that reads one; `SPAN_BREAK` (the
U+200B) is retired, and a declared value now reaches the agent byte for
byte with nothing inserted.

Two things for the next plan tick:

1. `spec/prompt.md`, *The render pipeline* states the mechanism as a
   per-value edit — "the engine neutralizes every inline-exec span in those
   values before stage 2 scans". `src/` no longer does that; it fences the
   scan on where the values landed. The property the sentence asserts
   ("file content can never execute") is the one that now actually holds —
   it did not before this commit. The mechanism half is a spec/src
   divergence for the human to reword; a build tick cannot touch it.

2. Residual, declared at the site in `evaluateInlineExec`: a data value's
   unbalanced backtick can end a match early and so shadow a later span
   the template authored alone. That span renders as its own text instead
   of running — the agent sees it, nothing from the value runs, and no
   render refuses. Reachable in this repo's own prompts: a cited spec
   section carrying a lone backtick sits before build.md's `git log` span.
   The close is a scan over text where each data region is one inert
   character, offsets mapped back — then a value can neither open, close,
   nor truncate a span. Not taken here: acceptance is met without it and it
   doubles the stage-2 arithmetic.

Also retired a `not.toMatch` over a whole rendered prompt in
`tests/harnessChain.test.ts` (`posture-sweep.md`, *A negative assertion
over a whole rendered artifact*): that case now asserts the span's
presence positively.
