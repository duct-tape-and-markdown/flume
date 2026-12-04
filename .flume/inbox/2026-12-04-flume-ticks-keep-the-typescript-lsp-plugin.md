# flume's own ticks keep the typescript-lsp plugin

`spec/chain.md`, *Per-phase agent assignment*, now makes a tick's plugins an
allowlist that is empty by default (`ClaudeCodeOptions.plugins`, declared as
`agents.plugins` per `spec/harness.md`). Today this repo's ticks load
`typescript-lsp@claude-plugins-official` because `.claude/settings.json`
enables it, and its ticks rely on it: `code-navigation.md` makes LSP the first
instrument, and `posture-sweep.md` says an absence verdict needs LSP
references.

So when the allowlist ships, `.flume/declaration.ts` names
`typescript-lsp@claude-plugins-official` in `agents.plugins`, in the same
change. Without that, flume's ticks lose LSP without any error.
