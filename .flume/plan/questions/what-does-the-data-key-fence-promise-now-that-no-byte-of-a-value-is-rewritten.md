# What does the data-key fence promise, now that no byte of a declared value is rewritten?

`spec/prompt.md`, *The render pipeline* states the mechanism per value:

> A phase that substitutes content it did not author — a spec section, a queue
> entry, a diff — declares those keys as data (`Phase.promptDataKeys`), and the
> engine neutralizes every inline-exec span in those values before stage 2
> scans, so file content can never execute.

**Verified on the tree this tick.** `src/` no longer edits the values.
`substitutePlaceholders` walks the template and reports the offsets each
declared value's bytes took (`DataRegion`); `evaluateInlineExec` runs no match
that reads one (`readsData`). The `SPAN_BREAK` zero-width space the old
mechanism inserted is gone, retired by 1f6a3137 (`build: fence the inline-exec
scan on where a data value landed`).

The sentence's *property* — file content can never execute — is the one that
now actually holds; the shipped note says it did not before that commit,
because a bare backtick closing a template-opened span cannot be broken from
inside the value without rewriting the byte.

So the divergence is the mechanism half, and it is not only internal. What a
declared value carries now reaches the agent byte for byte, and the rendered
prompt persisted under `rendered-prompts/` is those same bytes
(*The rendered prompt is persisted before the agent runs*). The old sentence
promised a value the engine had edited; a chain author reading it today is
told its spec sections arrive modified when they arrive intact.

## Options

1. **Reword the mechanism to the offset fence, and state the byte-for-byte
   guarantee.** "The engine runs no inline-exec span that reads a declared
   value's bytes, and rewrites none of them: a declared value reaches the
   agent as the file holds it." Cost: the paragraph now has to say what
   happens to a span that straddles the boundary — the engine skips it and
   shows the agent its command text, which is the behavior three cases pin
   (`tests/Prompt.test.ts`, the `PROMPT-DATA-KEYS` block).
2. **Reword as in 1 and bound the truncation too — and the clause is now a
   statement of fact, not a debt.** When this file was opened, the truncation
   half was owed work: a value's unclosed backtick could end stage 2's match
   early and shadow a *later* span the template authored alone, which then
   rendered as text instead of running. That shipped at bf33d6e4
   (`A-DATA-VALUES-BACKTICK-SHADOWS-NO-TEMPLATE-AUTHORED-SPAN`). Verified on
   the tree this tick: stage 2 matches over a scratch text where each declared
   region is one U+0000 (`dataShadowedScan`, `src/Prompt.ts`), so **which spans
   match is a fact about the template alone and no byte a value carries can
   shadow, extend, or close one**, and every match the template owns is
   evaluated or refuses the render. The one arm that remains is the straddle: a
   match that *reads* a declared region is skipped and shown to the agent as
   its own command text, which the three `PROMPT-DATA-KEYS` cases pin. So the
   clause states shipped behavior in two halves — a template-authored span
   reading no declared value is evaluated or refuses; one that reads a declared
   value is skipped and shown as text — and the reword is the section catching
   up to the engine rather than the engine owing the section. Cost: still a
   clause.

3. **Restore the per-value edit in `src/` so the sentence stands.** Cost: it
   reintroduces exactly what the note refutes — the straddle is not fixable
   value-locally, so the per-value edit cannot deliver the property the
   sentence claims, and it mutates bytes the operator reads back off disk.

**Recommendation: 2.** 1 is the minimum honest reword and 2 costs a clause
more while putting the engine's debt to the template in the section that
governs it. 3 is refuted by the note that shipped the fence: the sentence
describes a mechanism that could not hold its own promise.

This is a spec edit either way — a build tick cannot touch the spec locus, so
the mechanism sentence stays wrong until a human rewords it.

Source: plan-inbox drains of
`.flume/plan/notes/NO-BYTE-OF-A-DECLARED-DATA-VALUE-RUNS-AS-AN-INLINE-EXEC-COMMAND.md`
and `.flume/plan/notes/A-DATA-VALUES-BACKTICK-SHADOWS-NO-TEMPLATE-AUTHORED-SPAN.md`
(option 2's second half).
