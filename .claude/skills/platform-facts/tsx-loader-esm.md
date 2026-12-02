<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A registered tsx loader parses a `.ts` module as ESM whatever `type` says

Once tsx's ESM loader is registered process-wide — `node --import tsx`, or
tsx's own CLI — a `.ts` module it resolves parses as a module whatever the
nearest `package.json` `type` says; only the esbuild transform reads the
manifest, to pick its own output format. A
chain under a manifest with no `type` and a real `import` statement loads
clean, while the same manifest over a top-level await refuses, the transform
arm. So a CJS-context refusal keyed on an import statement is unreachable
through any CLI spawned under the registered loader, which is how this repo's
test lane spawns it, and reachable only where `tsImport` loads the chain under
plain node, as the published build does: drive that arm at the loader
directly, and take the top-level-await arm when a verb must be driven. A
different claim from *tsx decides a module's interop shape from the nearest
`package.json` `type`*, which is the shape of a load that succeeds; this one
expires when a registered loader starts honouring `type`.

**Source:** Measured, tsx 4.21 under node 22.
