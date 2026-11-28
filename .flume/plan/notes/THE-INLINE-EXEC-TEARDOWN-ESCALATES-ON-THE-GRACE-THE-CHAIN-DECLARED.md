# The render's grace landed; `flume render` was reading a stale bound

Shipped as declared: `RenderOptions.killGraceMs`, stated by both engine call
sites, folded to `DEFAULT_KILL_GRACE_MS` only where the caller states none.

Two things the next plan tick may want.

**`Dispatcher.render()` rebound no agent bounds.** It rebinds
`entryExtension`, `maxEntryDepth` and `pendingDir` off the chain it loads, but
not `bounds` — so `agentKillGraceMs`, which `spec/chain.md` (*Supervisor
policy is a chain-overridable default*) calls a per-tick read, reported the
constructor's fallback for the whole life of a `flume render` process whatever
the chain declared. Nothing consumed it there before this entry, so it was
latent rather than wrong. Fixed in the same commit (one line beside the other
three rebinds) because the render's own teardown is the first consumer on that
path. If plan wants that stated as its own behavior with its own pin, the
entry is "a preview's reported grace is the chain's, not the constructor's" —
no test covers it today beyond the cap case reaching it through `tick()`.

**`terminateProcessTree`'s doc enumerates its forwarding sites.** It named
two (`src/claudeCode.ts`, `src/gateDeadline.ts`); this adds `src/Prompt.ts`.
That is a set the program holds, stated in prose on the bottom rung
(`engineering.md`, *A count is a meaning, never a token*) — the fourth
teardown makes it stale again with nothing resolving it. Not queued: no drift
measured, and the respelling would be a pin over a comment's enumeration.

**`api.renderPrompt` is the raw export**, so a chain rendering a prompt itself
states the grace by hand. Not an engine-held fact being rediscovered — the
chain *is* the declaration — but it is the one field on that surface a
consumer has to copy from its own `supervisorPolicy`.
