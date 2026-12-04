<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A headless `claude -p` loads every plugin the project enables, and `--settings` disables one only by name

Under `--setting-sources project`, the binary loads each plugin
`.claude/settings.json` sets true in `enabledPlugins`. A plugin can be a mod,
which rewrites the prompt or allows and denies tool calls, so a plugin enabled
for interactive sessions also runs in every tick.

A `--settings` value with `enabledPlugins: { "<name>@<marketplace>": false }`
keeps that plugin from loading. The map merges key by key: an empty
`enabledPlugins` and a `"*": false` key each disable nothing. To load fewer
plugins than the project enables, name each one to disable. The init event's
`plugins` array lists what loaded, and that list is how to check.

**Source:** Probed on Claude Code 2.1.336 (2026-12-04): a scratch project enabling `typescript-lsp@claude-plugins-official`, run with `-p --output-format stream-json --verbose --setting-sources project --strict-mcp-config`. The init event listed the plugin at baseline, with `{}`, and with `{"*":false}`, and omitted it with the plugin's key set false.
