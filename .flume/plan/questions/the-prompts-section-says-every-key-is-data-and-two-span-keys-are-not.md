# *The prompts and their discipline* says every key is data — two are not

`spec/harness.md`, *The prompts and their discipline* states that "every key
the package substitutes — its own composed values, a cited spec section, a
queue entry, and a consumer's slot text alike — is declared as data, so the
engine neutralizes inline-exec spans in all of them before it scans
(`spec/prompt.md`, *The render pipeline*): what a prompt quotes reaches the
agent inert, whoever wrote it."

Two halves of that sentence no longer match the tree. The spec is the human's
surface, so this is not an entry.

**Verified on disk this tick.**

- **Two keys the package substitutes are deliberately not data.**
  `PLAN_SLICE_PROMPT_SPAN_KEYS` (`harness/prompts.ts:351`) names
  `PENDING_NOW` and `PLAN_STATE`, each carrying an inline-exec span the
  package authored and needs run; its own doc calls the data treatment "the
  wrong one for the prompt's own listing — an unrun span shows a plan tick
  the command text where the queue should be" (`:338`-`:342`). So the
  universal is false in the direction that matters: it reads as a safety
  property over every key the package substitutes, and the exemption is the
  package's own.
- **"Neutralizes ... before it scans" is the retired mechanism.** 195c7ff9
  replaced that sentence in the cited section with the positional fence: a
  declared value "reaches the agent byte for byte, as the file holds it", and
  a span whose text reads one "is skipped and shown to the agent as its own
  command text". The cite in *The prompts and their discipline* therefore
  resolves to a section that states something else. The engine agrees with
  the new wording (`dataShadowedScan`, `src/Prompt.ts:739`; "Skipped, never
  rewritten" at `:826`), and `harness/prompts.ts:196` already states it that way
  ("makes the engine run no span that reads them").

Why it matters beyond wording: this section is what a consumer reads to learn
what the package does with content it did not author. Today it promises a
property over *every* key, where the package exempts two by name — and names
a mechanism that would rewrite a value the engine is careful never to touch,
which is the half an operator reading a prompt back off disk depends on.

## Options

1. **State the fence and the exemption.** The sentence becomes: the package
   declares as data every key carrying content it did not author, so the
   engine runs no span that reads one and the value reaches the agent byte for
   byte; the spans the package authored and needs run are declared separately
   and are the exception. Keeps one section answering both questions a
   consumer has.
2. **Fix the mechanism half only** — "runs no span that reads them" for
   "neutralizes … before it scans" — and leave the universal. Cost: the
   universal stays false, and it is the half that reads as a guarantee.
3. **Drop the sentence and point at `spec/prompt.md`.** Cost: the section
   stops saying what *the package* does, which is the only thing it is for;
   the engine's half is already one page away.

**Recommendation: 1, stated as a rule over authorship rather than over "every
key".** The exemption is not an exception to the safety property — it is the
line between content the package wrote and content it quotes, which is the
distinction the whole mechanism keys on. Naming it that way leaves nothing to
go stale when the roster of span keys moves, and avoids counting them, which
`engineering.md`, *Narration is the ladder's bottom rung* ("A count is a
meaning, never a token") leaves accurate only by hand. 2 is 1 with the false
half kept; 3 spends the section.

Source: the sweep's retired-claim pass over 195c7ff9 (plan-sweep,
`retiredThrough` 4cdd3c97).
