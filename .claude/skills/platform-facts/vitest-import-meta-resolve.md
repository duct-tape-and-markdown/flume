<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# vitest's transform leaves `import.meta.resolve` undefined

Under vitest 2.1.9's SSR transform `typeof import.meta.resolve` is
`"undefined"`, while plain node 22 ESM answers `"function"` and has since
node 20.6. A `src/` module that resolves a dependency's path through it
typechecks, runs under `flume`, and throws under the suite — the one lane
that would catch the mistake is the lane it breaks. Resolve through
`createRequire(import.meta.url).resolve(...)` instead, which the budget
hook's loader lookup does. The fact expires when a vitest transform ships
`import.meta.resolve`, at which point the workaround's cite here goes stale
and the sweep's expired-narration lens retires it.

**Source:** Measured on a one-case suite against a scratch root, 2026-09-24 (vitest 2.1.9's SSR transform against plain node 22 ESM).
