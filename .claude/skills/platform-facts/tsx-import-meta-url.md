<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# `tsx` decorates `import.meta.url` with a namespace query

A chain module loads under `tsx`, and `import.meta.url` can then arrive as
`file:///…/chain.ts?tsx-namespace=…`. Handing that URL to `createRequire`
fails on every call, because the specifier is no longer a plain file URL.

Strip the query first: `createRequire(import.meta.url.split("?")[0])`.

**Source:** Measured as a worktree hook failing on every tick in a consumer chain. No tsx or node version recorded.
