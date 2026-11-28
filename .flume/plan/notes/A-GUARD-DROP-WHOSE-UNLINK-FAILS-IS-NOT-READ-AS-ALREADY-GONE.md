# The drop is loud; the wait locks' half stays unbounded by design

`atMostOnceDrop` (`src/pidClaim.ts`) now warns on any unlink failure but
ENOENT, naming the file and `String(err)`, and takes an optional `Logger`
defaulting to `consoleLogger`. Said, not thrown: every call site is an exit
handler (`src/cliLoop.ts`, `src/cliTick.ts`) or an unwinding `finally`
(`src/waveMerge.ts`, `src/singletonTick.ts`, `src/git.ts`,
`src/cliExclusive.ts`), where a throw replaces the error being unwound or
skips the sibling guard released on the handler's next line.

Two things the next derive may want.

**The stake's callers still drop to the console.** Only `acquireWaitLock`
passes its own logger; `stakePidClaim` has no `log` parameter, so the loop
lock, the tip claim and the entry claim narrate a failed drop on
`consoleLogger` even where the chain routed narration elsewhere. Threading
one means a third positional optional on `stakePidClaim(path, stateRoot?,
log?)` and touching its three callers — judged out of scope here, filed as
the shape question. Nothing is lost today: all three callers log to the
console anyway.

**Self-refusal is not the missing bound.** I considered closing the wait
locks' unbounded half by having `acquireWaitLock` refuse when the live
holder's pid is its own, which is exactly the shape a failed ship-lock drop
leaves. It is wrong: a same-pid holder is legitimate — concurrent in-process
acquires of one lock wait on each other's live pid (`turnSeq`,
`src/waitLock.ts`), which is why the merge stage serializes its spans before
they reach the lock. So the warning really is the whole loudness on that
side, and the doc now says so rather than naming a refusal that does not
exist. If plan wants a real bound it has to come from the holder's side —
the lock statement recording that its drop failed — which is a write that
fails for the same reason the unlink did.
