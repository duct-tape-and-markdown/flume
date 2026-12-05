# The acquire's third open is still a wall

Shipped: `probeHolder` (`src/waitLock.ts`), reached from `acquireWaitLock`'s
create arm. Create and holder probe now share one bound —
`CONTENDED_OPEN_ATTEMPTS`, renamed from `CONTENDED_CREATE_ATTEMPTS` because it
counts both opens; the refusal now says "opens of it" rather than "exclusive
creates", since either open can be the one that spent it.

Observed while there: the acquire makes a third class of open the fold does
not reach — the turns queue. `turnAhead` readdirs `<path>.waiting` and reads
each standing turn through `livePidClaimAt`, and both throw on every errno but
ENOENT. On the host that answered the lane's wall, a turn file whose
withdrawal has not finished landing answers the same EPERM, and so can the
directory while a sibling's withdrawal is in flight. A merge stage then walls
at the queue instead of at the lock: the same symptom one file over, and the
lane's message would again name only an open and a path.

I did not extend the fold there, because the reading is not the create's. An
unreadable turn is neither "live, hold its place" nor "dead, remove it", and
nothing in `spec/loop.md` ranks them: folding to live stalls behind a turn
nobody will take, folding to dead takes a live sibling's place in the queue.
The bounded-wait shape that shipped here (leave it standing, retry, refuse by
name once the bound is spent) looks right to me, but it wants a ruling on what
an unreadable turn means before it ships.

Test note: `holderAt` in `tests/waitLock.test.ts` now reads through
`pidClaimIn` (`tests/helpers/waitFor.ts`) — sync, through `node:fs` — because
that file injects its faults on `node:fs/promises` opens, and a disk verdict
read through the function under fault answers the fault instead of the disk.
