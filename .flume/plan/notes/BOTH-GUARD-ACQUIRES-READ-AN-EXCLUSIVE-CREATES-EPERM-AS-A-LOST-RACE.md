# The stake's EPERM leg took the probe's fold with it

`readRefusedCreate` (`src/pidClaim.ts`) is the one home: the errno set, the
holder probe with the probe's own `EPERM` folded, the stale-file reclaim, and
the cause the wall refusal carries. `src/waitLock.ts` gave up its bound, its
poll, `probeHolder` and `ProbedHolder` to it and now reads three answers
(`held` / `reclaimed` / `unexplained`).

Two things for the next derive:

1. The acceptance named the stake's create only. A create-side `EPERM` means
   nothing on win32 unless the probe behind it is folded too — it is the same
   name, one syscall later, and the lane's wall cannot say which open gave it.
   So the stake took the probe leg as well, by sharing the wait lock's fold
   rather than growing a second one. The arms I shipped inject the create
   fault only; the probe fault's arms stay the wait lock's suite, which now
   exercises the shared reading.

2. `contendedCreateRefusal` takes the name of the guard being taken. The wait
   lock passes its label; the stake has none, so its wall reads "could not take
   the guard file (<path>)" — the file, never which guard. Both callers know
   their own name (`src/git.ts`, `src/entryClaims.ts`). A `label` on the
   stake's opts would close it; I left the stake's surface where the entry put
   it rather than widening it unasked.

Nothing is owed to a lane: the input is injected on this host, from the shape
run 47425319445 reported.
