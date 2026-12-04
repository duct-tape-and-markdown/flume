# The operator rules live only as prose, and their only copy is outside flume (operator session, JC-LAPTOP)

The loop rules an operator session must follow are enforced by nothing.
Agents see them only in a user-level playbook in dotclaude
(`user/.temper/skills/operate-flume-loop.md`). It restates:

- commit in the primary checkout mid-run only through `flume exclusive --`
  (`docs/CLI.md:372`);
- find out who wrote `.flume/stop` before removing it;
- judge liveness by `flume status`, not `pgrep`.

That copy names flume's verbs and paths. When a release renames one, the copy
goes stale and nothing reports it.

Claude Code mods (v2.1.287+) are a new place to enforce these rules. A mod is
a plugin whose hooks module can deny a tool call (`tool.call`) or draw a live
pane (`ui.render`). A plugin shipped with flume would be versioned with the
verbs it names.

## What a design has to settle

- **Ticks load it too.** Ticks run with `--setting-sources project`
  (`src/claudeCode.ts:177`). A plugin enabled in a consumer's
  `.claude/settings.json` therefore loads inside every tick as well as in
  operator sessions. Only flume can tell the two apart.
- **The mod API is early access** and changes between Claude Code releases.
  A mod that gets every fact from the flume CLI and holds no loop logic keeps
  that churn at the edge, the way `src/claudeCode.ts` does for the agent.
- **`flume status` prints text only** (`docs/CLI.md:39`). `flume log --json`
  exists, but status has no `--json`, so a pane would have to parse prose.
- **Mods are not sandboxed.** A mod can allow a call that deny rules would
  block. A flume plugin should only ever deny.

## Options

1. Flume ships one plugin with a commit guard (deny `git commit` while a
   supervisor is live and the command is not under `flume exclusive`) and a
   status pane over `flume status`.
2. Flume ships nothing; enforcing the rules stays the operator's own config.
