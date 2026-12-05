# The ceiling's real upper bound sits where no budget pin reaches

Shipped: the warrant now names the slowest wait a caller makes — the park
`signalledLoopRun` (`tests/cli.test.ts`) waits on, behind the bootstrapper,
tsx's re-exec into the supervisor, the supervisor's chain load, and a tick
child's own startup and chain load — and names the contended `afterMerge`
host, never a one-file one. Ceiling 10_000 → 25_000. Pins green, lane green.

Observed while sizing it, and the reason the figure is not larger: the
"inside the budget" relation pin reads `SPAWN_BUDGET_MS` (120_000) alone, but
that is not the smallest ceiling a `waitFor` case actually runs under.
`tests/loop-process-boundary.integration.test.ts` and
`tests/tip-claim.integration.test.ts` both call `waitFor` and declare no
file-scope `vi.setConfig` at all — each case carries a bare `30_000` literal
instead. The two budget pins in `tests/subprocessHelper.test.ts` are scoped
to default-lane files and to files that do declare, so neither reaches those
two.

Why it matters for this entry's own subject: the relation pin would have
stayed green on any ceiling up to 119_999, while anything past 30_000 blows
those two cases as the runner's timeout — naming no awaited thing, which is
precisely the degradation the relation exists to prevent. The bound that
binds is one layer outside the pin that claims to hold it. I sized under the
literal rather than under the constant, which means the chosen figure rests
on prose I just wrote and not on a check.

Two candidate entries, same family: give the integration lane the same
file-scope budget declaration the default lane's spawning files declare (so
the budget pins reach it), and then let the relation pin read the smallest
ceiling any `waitFor`-calling case runs under rather than the one constant.
`ownCeiling` in `tests/helpers/spawnBudget.ts` already decodes a registrar's
own numeric ceiling; it is module-private today.
