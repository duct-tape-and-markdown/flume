<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A plain `import()` is pinned; `tsImport` re-reads

A plain `import()` of a fixed path is pinned to its first evaluation for the
life of the process; only a changed URL (a query string) evaluates it again.
`tsx`'s `tsImport` re-runs the transform of the entry and its dependency
subgraph on every call, so a module broken between two calls always throws
`TransformError` rather than returning the earlier evaluation. Whether a
second call *re-evaluates* follows the nearest `package.json`'s `type`: under
`"type": "module"` it answers the bytes on disk now, and in a CommonJS context
it answers the first evaluation, which no URL query busts.

So an in-process `tsImport` under `"type": "module"` sees the disk as it is
now. A re-read that leans on that holds only while the load goes through
`tsImport`, and only under that manifest.

**Source:** Measured on tsx 4.21 under node 22.20, 22.23 and 24.21.
