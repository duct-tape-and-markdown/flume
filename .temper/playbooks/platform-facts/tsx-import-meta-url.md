## `tsx` decorates `import.meta.url` with a namespace query

A chain module loads under `tsx`, and `import.meta.url` can then arrive as
`file:///…/chain.ts?tsx-namespace=…`. Handing that URL to `createRequire`
fails on every call, because the specifier is no longer a plain file URL —
measured as a worktree hook failing on every tick in a consumer chain.

Strip the query first: `createRequire(import.meta.url.split("?")[0])`.
