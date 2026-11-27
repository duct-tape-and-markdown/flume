# `flume exclusive` starves behind a wave that merges span after span (operator session)

Observed 2026-11-27 on this repo, `maxParallel: 2`. An operator's
`flume exclusive -- …` (the release cut) waited from 20:37 to past 21:04 for
the ship lock while one build tick (pid 1916141) merged four spans in a row,
each a full afterMerge suite. It got the lock only after `flume stop` ended
the wave.

The ship lock is a polled wait-lock with no queue (`acquireShipLock` over the
wait-and-reclaim guard; `DEFAULT_POLL_MS` 250). A wave releases it after one
merge and re-takes it for the next waiting span at once, so a waiter sleeping
between probes never sees it free. The poll constant's doc rests on "at one
merge span per tick the lock is uncontended anyway", which a fanout wave with
several finished spans falsifies.

`spec/loop.md`, *The ship lock and the worktree lock*, says exclusive "takes
the ship lock — waiting as a sibling tick would" and is "how an operator
lands a commit on trunk mid-run". A wait that never ends while the run lasts
is not that. Candidate shape: a waiter leaves a ticket beside the lock and a
releasing holder yields to a standing ticket before re-acquiring. Any chain
with an operator meets this, so it is the engine's.
