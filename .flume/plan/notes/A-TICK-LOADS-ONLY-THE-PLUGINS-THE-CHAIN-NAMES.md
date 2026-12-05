# The plugin allowlist ships; this repo's adoption is still owed

The engine and harness halves landed: `ClaudeCodeOptions.plugins`, the
`enabledPlugins` disables the adapter composes off the invocation cwd's
`.claude/settings.json`, the refusal on a settings file that will not read or
parse, and `agents.<phase>.plugins` forwarding. Full suite green.

**The adoption is the operator's, and it is load-bearing.** This repo's
`.claude/settings.json` enables `typescript-lsp@claude-plugins-official`, and
the new default is empty, so until `.flume/declaration.ts` names that id under
every phase's `agents.<phase>.plugins`, each tick runs with no language server
(`code-navigation.md` tells a tick to reach for LSP first). A build tick cannot
land that edit: the rails gate validates the candidate `.flume/declaration.ts`
with the *running* supervisor's schema, which has no `plugins` field, so the
edit reverts whatever else the commit is right about (measured at 48d3526).
The sequence is: this commit merges, the operator edits the declaration and
relaunches, and only then does a tick run on the new default.

**A pin plan may want, once that edit exists.** The two sides — the settings
file the interactive sessions load and the list the declaration names — can
now drift silently: enabling a plugin for sessions alone takes it off every
tick with nothing red. The agreement arm belongs in `tests/chain.test.ts`
(read the enabled set off `.claude/settings.json`, assert every phase's
declared `plugins` names it), and it cannot ship with this commit because it
reds until the declaration adopts. Worth an entry filed *after* the operator's
edit, not before.

**No CHANGELOG line** — mined from git history, so the commit body carries
the breaking default. Whether `docs/` wants a migration page is plan's: the
authoring page states the new behavior, but nothing tells an existing consumer
their ticks just stopped loading a plugin.
