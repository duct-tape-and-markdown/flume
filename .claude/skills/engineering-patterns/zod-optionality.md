<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Zod optionality

Three shapes with distinct meanings. Under `exactOptionalPropertyTypes`
the type side tells them apart too:

- `.optional()`: may be absent, never null.
- `.nullable()`: always present, may be null.
- `.nullish()`: absent or null.

## `.nullable().optional()` parses exactly as `.nullish()` does

Chained in either order, the pair accepts and rejects the same inputs as
`.nullish()` and returns the same data, while reading as if it meant
something else. Never chain them; write `.nullish()`.

**Source:** probe on this host, zod 4.4.3 under node 24.21.0, 2026-12-10: `{}`, `{ v: null }`, `{ v: undefined }`, `{ v: "x" }` and `{ v: 1 }` parsed identically through `.nullable().optional()`, `.optional().nullable()` and `.nullish()`.
