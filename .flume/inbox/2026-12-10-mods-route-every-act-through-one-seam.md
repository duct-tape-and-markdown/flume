# Claude Code mods route every act through one seam, and deny before the act (design review session)

A design review read Claude Code's mod system (2.1.341; read from the binary's
bundled examples and messages, no published docs) against flume. Two
observations for analysis.

**One seam.** A mod registers `on(event, ($, e, next) => ...)`. Every act,
the engine's own included (`tool.call`, `prompt.compose`, `ui.render`), is an
event passed down one chain; built-in plugins sit innermost, so the default
behavior is just the last layer. Order is authority: managed plugins seat
outermost and see each result last. flume's kernel instead exposes several
named injection points (`Phase.gates`, `Phase.handoff`,
`Phase.writablePaths`, `Chain.order`, `Chain.entryExtension`). Question: are these one seam with typed events, and would that
let the harness package sit in the same stack as a consumer's declaration?

**Deny before the act.** flume's fence diffs a tick's commit against
`writablePaths` and reverts on violation (`docs/INTENT.md`, *The spine*), so a
violation costs the whole tick. A `tool.call` hook denies the write before it
lands. Depends on #51 (ticks load project-enabled plugins) and overlaps #52.

Options:
- Collapse the seams into one typed event chain.
- Keep the seams; add pre-act fence enforcement through a tick-scoped mod.
- Neither: the mod API is early access and moves between releases.
