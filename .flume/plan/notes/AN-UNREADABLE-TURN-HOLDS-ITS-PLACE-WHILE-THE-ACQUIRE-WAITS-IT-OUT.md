# The queue read now shares the holder probe, and two things it left standing

Shipped as written. `turnAhead` (`src/waitLock.ts`) reads a standing turn
through `probeHolder` (`src/pidClaim.ts`) — now exported for its second
caller — so `EPERM` over a turn is contention: the turn is left standing, the
shared `contendedOpens` bound is spent, and `contendedCreateRefusal` names the
turn file once it is gone. A readable live turn resets the bound, as a named
holder's does.

Two observations for the next derive.

**The readdir still walls.** Scoped out by the entry, and still true: the
queue's `readdir` folds `ENOENT` only, so an `EPERM` on the directory — not
the file — throws out of the acquire. It is the same win32 window one level
up (a `.waiting` dir whose rmdir has not landed), and nothing in the tree or
on the `windows` lane has measured it, so there is no input to pin and the
fold would be a guess. If a lane run ever names an open of a `*.waiting`
path, that is the measurement; until then it stays unfiled rather than filed
unmeasured.

**`contendedCreateRefusal`'s name has drifted.** It is raised over three
opens now — the exclusive create, the holder probe, and the turn read — and
only the first is a create. The message is accurate (it names the file the
host refused, whichever one that was); the identifier reads narrower than its
callers. A rename is behavior-free debt, not an entry on its own; worth a
sweep lens cite if the family grows a fourth caller.

No test in `tests/waitLock.test.ts` asserted the old `PidClaim | null` shape
of `turnAhead` directly, so the union cost nothing at the seam — the three new
cases key their injected fault on the turn path through the `refusedReads`
map the holder-probe arms already carry.
