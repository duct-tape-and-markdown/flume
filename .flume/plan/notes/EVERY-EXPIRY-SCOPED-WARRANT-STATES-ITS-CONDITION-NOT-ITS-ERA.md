# Both era-scoped warrants in src/Prompt.ts now state conditions

Shipped as written; behavior-free, so nothing new is pinned.

- `priorAttemptLines`: "the anchor every variant now carries" became the
  condition — the anchor is `PriorAttemptEnvelope`'s, carried whatever mode
  tagged the record, so it renders once; only a variant that anchored itself
  differently from the envelope would move it into `modeLines`.
- the `gate-revert` arm's `Gate message:`/`Gate verdict:` warrant: the
  reference to "the bare `Verdict:` this line once carried" became what the
  two fields decide — one label over both would be right only where the gate
  makes one statement, which `message` and `verdict` say it does not.

Observed while re-reading the file: `prependPriorAttemptBlock`'s own doc
("rendered distinctly per variant ... a reverted commit, a clean exit, a
platform cut-off, or a commit that landed and the chain declined")
enumerates four of the six modes `PRIOR_ATTEMPT_MODES` holds, leaving
`tip-moved` and `render-refused` unnamed. That is the *count is a meaning*
bullet of the same section, not this entry's lens: no suite arm resolves the
list, so it stays accurate only by hand while reading as complete. Left
standing — this entry was scoped to the two expiry warrants, and the fix
(drop the enumeration, point at the roster) is a separable edit.
