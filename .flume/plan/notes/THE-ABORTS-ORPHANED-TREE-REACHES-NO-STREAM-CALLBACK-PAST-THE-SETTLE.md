# The orphan's chunks stop at the provider, and that closes two downstream reads

Shipped as written: `orphaned` is set in the undelivered arm of `onAbort`
(`src/claudeCode.ts`) and both data listeners early-return on it, so the
listeners stay attached (pipes keep draining) while neither capture grows and
neither caller callback is called again.

Two downstream facts the entry's note named, re-read on this tree:

- `withSessionCapture` (`src/sessionCapture.ts`) reads `captureError` only
  *after* `await stream.end(...)`, so a write arriving past the settlement
  errored into a field already read — the orphan's bytes were a capture
  failure nobody could surface. With the forwarding stopped at the provider,
  no write reaches the ended stream at all, so that read needs nothing.
- `invokeAgent` (`src/tickAttempt.ts`) passes `onStdout`/`onStderr` straight
  to `process.stdout.write`, which is how the orphan's output reached the
  operator's terminal after the tick had been decided. Fixed at the provider,
  not there: every consumer of the seam inherits the bound.

Beside the entry's named test I added one the entry did not list, green on the
base: "an agent abort whose teardown delivered its SIGTERM keeps forwarding
the dying tree's output until its close". It is the acceptance's
"the delivered arm is untouched" half — on that arm the invocation has not
settled, so the dying tree's output is still the caller's. If plan wants it
judged, it is a `pins[]` line on a future entry; nothing else owns it today.

No blocker. The guard is one flag in one closure; no surface changed, so no
consumer outside `src/claudeCode.ts` sees a new shape.
