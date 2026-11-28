# The grace is pinned; its three sibling rebinds on the render path still are not

Shipped: a case in `tests/Dispatcher.test.ts` reads
`Dispatcher.agentKillGraceMs` twice over one dispatcher — before any load
(the engine default the constructor binds) and after a `render()` over a
chain declaring `killGraceMs: 321`. Deleting the render rebind reds the
second read at 5000, measured.

Observed: that getter had no assertion anywhere in the suite before this —
`tests/cli.test.ts` names it in prose only, and the `flume tick` teardown
line that prints the number is pinned through the CLI's own output, never
through the getter. So this is the first read of the engine's reported fold.

For plan: the rebind the entry named has three siblings one line above it in
`Dispatcher.render` — `entryExtension`, `maxEntryDepth`, and `pendingDir` —
and none of them is pinned on the preview path either. The suite drives
`render()` in exactly two places (a template-unreadable
refusal and the queue-order preview), and `tests/cliRender.test.ts` names
none of the three. `pendingDir` is the one with a behavior arm rather than a
teardown number: a preview over a chain declaring a relocated queue reads
the default directory if that line goes, so it would show an operator a
pickable set and an entry from a queue the tick never reads. Same family,
same latency as this one — worth an entry whose acceptance is a render over
a chain with `pendingDir` declared, with the other two riding the same case
if they fit.

No blockers. Suite file green (509 passed), `pnpm tsc --noEmit` clean,
`tests/commentCitations.test.ts` and `tests/docComments.test.ts` green over
the new comment block.
