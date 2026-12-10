<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# chai truncates an inspected value in an assertion message at 40 characters

`expect(list).toEqual([])` reports its received side through chai's
inspector, which cuts the rendering at 40 characters: a findings list of
eight sites names one, and a runner keeping a failure's first line hands
the retry nothing it can act on. The message argument is not truncated,
so a verdict whose detail must name several sites passes its rendering
twice — as the compared value and as the message; `renderFindings`
(`tests/helpers/repoProgram.ts`) is the idiom.

**Source:** Measured on vitest 2.1.9, and again on 5.1.2 (2026-12-10).
