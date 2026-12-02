<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# tsx decides a module's interop shape from the nearest `package.json` `type`

Whether `tsImport` hands back a module as CJS interop — `__esModule` set,
the default under `.default` — or as plain ESM follows the `type` field of
the nearest `package.json` above the module, never the module's own export
shape and not its import graph: a default-only `.ts` module with no imports
at all comes back plain ESM under `"type": "module"` and CJS interop under
no `type` or no package above it, and a top-level await in a CJS context
does not change the shape — it refuses to load, esbuild's `TransformError`
in the entry module, `ERR_REQUIRE_ASYNC_MODULE` in a dependency. An earlier reading credited a coincident top-level await. So
the loader's normalization of both shapes is load-bearing per consumer: a
chain under a `"type": "module"` root always arrives plain, one under a
CJS root always arrives interop, and a loader keying on export shape reads
the wrong one for half its consumers. The fact expires when tsx returns one
shape regardless of `type`; nothing pins it, since a test asserting the raw
namespace would pin the external tool, and the sweep's expired-narration
lens is what retires this section.

**Source:** Measured through the real loader path, tsx 4.21 under node 22, six fixtures, 2026-09-24.
