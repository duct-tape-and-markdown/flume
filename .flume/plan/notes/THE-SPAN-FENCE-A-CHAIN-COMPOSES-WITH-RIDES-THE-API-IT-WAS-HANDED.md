# The span fence rides the api; its refusal class deliberately does not

Shipped as named: `api.shellWord` and `api.inlineExecSpan`, identity-same
with `src/shellWord.ts` and `src/inlineExecSpan.ts`, pinned per member in
`tests/chain.test.ts`. `hostShellWord` stayed off, per the entry.

Two observations for the next derive.

**`UncarryableSpanError` is on the root import alone, and a factory cannot
reach it.** A chain's only engine import is `import type`, so a factory that
wants to *catch* the refusal and decide — park this entry, fall back to a
weaker span — has no value to `instanceof` against. I left it off because the
engine already classes an escaped refusal as `render-refused` with the agent
never invoked, which is the designed outcome and needs no class; `FlumeApi`'s
error-class block exists for exactly the other case. So this is a judgement,
not an oversight: if a chain ever wants to decide rather than propagate, the
member is a one-line add and the same `per` covers it. Recorded here rather
than filed, because no consumer has wanted it.

**`harness/prompts.ts` imports both from `../src/` directly, not off `api`**
(lines ~63-65, used at `inlineExecSpan(...)` in the two plan-slice spans).
That is not consumer restatement — `harness/` is the package's own opinion
and imports `src/` by design (`spec/harness.md`) — but it reads like the
shape the sweep's *Consumer restatement* lens files, and the lens does name
`.flume/chain.ts` as a consumer. Worth a sentence somewhere if a sweep tick
re-files it: the harness is not a chain, and no `api` is in scope where those
spans are composed.

Also touched `src/index.ts` (the root-export comment now says which copy is
for which position) and `docs/CHAIN-AUTHORING.md`'s inline-exec notes, which
told an author to reach the root import from inside the factory.
