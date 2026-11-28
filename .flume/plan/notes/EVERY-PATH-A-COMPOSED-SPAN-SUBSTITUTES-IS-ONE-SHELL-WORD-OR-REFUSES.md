# The fence is keyed by the shell that reads the word, not by the host

The entry read `shellQuote` (`src/budgetHook.ts`) as the rule the package
re-derived narrowly. It is not quite one rule: its `process.platform` branch is
about *which shell receives the string*, and a span's command always reaches a
POSIX `sh` (`runInlineExec`), on win32 too. Sharing it verbatim would have
double-quoted inside a span there, where `$` and a backtick are still live --
the same defect one host over. So `src/shellWord.ts` ships two named forms:
`shellWord` (POSIX, every host, what a span takes) and `hostShellWord` (the
provider's own shell, what the budget hook's command takes). Index exports
`shellWord`, `inlineExecSpan`, `UncarryableSpanError`.

Three things for the next tick:

1. **`examples/prompts/plan.md` still teaches the weak fence.** Its four spans
   embed `"{{FLUME_DIR}}"` in double quotes, and a *prompt file* cannot reach
   the engine's fence -- only a chain composing the whole span in `promptArgs`
   can. So the shipped example is sound for a space and wrong for a `$`, and
   `docs/CHAIN-AUTHORING.md` now says so in those words rather than
   recommending the double fence. Moving the example chain's spans into
   `promptArgs` through `inlineExecSpan` would close it; out of this entry's
   scope, and it changes what the walkthrough quotes.

2. **Neither rule is on `FlumeApi`.** A chain composes `promptArgs` inside the
   factory, where `api` is already in hand; the `namespacedJoin` precedent
   (`src/index.ts`) puts a hook-time helper on both surfaces. Left off
   deliberately -- adding it is a surface decision, not this fix.

3. **Judge mechanics.** A `tests[]` line in a file importing a module the entry
   adds reds at base by collection failure, not by the defect: `runAtBase`
   overlays only test files. Both lines here were verified red for the real
   reason by reverting the composer in place. The base run proves less than it
   looks for this entry shape.
