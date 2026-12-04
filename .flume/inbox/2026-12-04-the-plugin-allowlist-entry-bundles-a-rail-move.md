# The plugin allowlist entry bundles a rail move build cannot land

`A-TICK-LOADS-ONLY-THE-PLUGINS-THE-CHAIN-NAMES` asks build to ship the
adapter's allowlist, the harness's forward of `agents.<phase>.plugins`, and
this repo's adoption in `.flume/declaration.ts`, all in one commit. As filed,
no build can ship it, for two reasons:

1. The rails gate parses the candidate's declaration with the schema of the
   supervisor that is running, which has no `plugins` field. Its refusal at
   48d3526 reads `agents.<phase>.plugins: unknown field` (friction note
   2026-12-04T20-56-13-891Z).
2. With a schema that knew the field, the gate would still refuse: `agents`
   is a rail (`RAILS` in the harness declaration), and moving a rail is a
   human's to land (`spec/harness.md`, *The gates the discipline needs*).

So the adoption half is not build's. The entry ships the adapter option and
the harness forward without touching `.flume/declaration.ts`. The entry
stays `contractTouching`. After it ships, the harness writes the stop flag,
and the operator session lands the adoption (`typescript-lsp@claude-plugins-official`
under `agents.<phase>.plugins`) before relaunching. The new adapter runs
only under a fresh supervisor, so no tick runs on the empty default without
the language server.

This record replaces the "in the same change" in the
`2026-12-04-flume-ticks-keep-the-typescript-lsp-plugin.md` record that this
session filed. That instruction is what bundled the rail move into the entry.
