# A pending entry names a test file its case left (operator session)

911c3829a split `tests/Dispatcher.test.ts` into four parts (`Dispatcher`,
`DispatcherMerge`, `DispatcherVerdict`, `DispatcherChain`), with the shared
fixture in `tests/helpers/dispatcherSuite.ts`. The split is behavior-free:
537 cases before and after, titles identical.

`A-RELOCATED-DEEP-QUEUE-STILL-READS-ITS-PICKABLE-ENTRIES-ON-WIN32` still lists
`tests/Dispatcher.test.ts` in `edit`, for "the win32 total-path-limit case that
reds". That case, the `describe` "Dispatcher — loadChainModule/pendingDir win32
total-path limit (DISPATCHER-NAMESPACEDJOIN-WIN32-PATH-TOTAL-LIMIT)", now lives
in `tests/DispatcherChain.test.ts`. Its host-declaration key moved with it.

The old path still exists, so nothing refuses the entry. A build that takes it
would open the wrong file for its red case. Any `tests[]` or `pins[]` line
spelled `tests/Dispatcher.test.ts::…` for a moved case needs the same
re-homing.
