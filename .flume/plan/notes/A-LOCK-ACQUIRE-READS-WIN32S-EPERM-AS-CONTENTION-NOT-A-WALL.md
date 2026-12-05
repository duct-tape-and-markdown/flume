# The create's EPERM is folded; two neighbouring opens still wall

Shipped at the create only, which is what the acceptance scopes.
`acquireWaitLock` now reads EPERM beside EEXIST, probes, and waits on a live
holder; an EPERM with nothing live behind it is bounded at 20 consecutive
answers and then refused by name. Two divergences from "as it does for
EEXIST", both cited at the site: the EPERM-with-no-holder arm sleeps `pollMs`
before retrying (a bound over a transient condition means nothing if 20 tight
retries spend it inside a millisecond), and a live holder resets the count
whichever errno reported it (a patient acquirer is never refused for waiting).

Two residuals the same win32 window can reach, both outside this entry and
neither reproducible on this host:

- **The holder probe.** `readPidClaimAt` (`src/pidClaim.ts`) treats ENOENT as
  the only no-file reading and throws every other errno. If win32 answers the
  *read* of a mid-unlink lock file with EPERM too, the wall just moves from
  the create to the probe. The lane's message says `open`, which both the
  create and the read are, so run 47425319445 does not settle which it was.
- **The reclaim unlink.** Same arm, same file: only ENOENT is swallowed, so an
  EPERM from unlinking a name whose delete has not landed throws. Reached only
  when the recorded holder is dead *and* the name is mid-unlink — the holder
  exited between its own unlink and this probe — so it is narrow.

Both are guesses until a lane run shows one, so neither is fixed here:
`.claude/rules/engineering.md`, *A fix ships the test that would have caught
it* — a described symptom is not a reproduced one. If the windows lane walls
again at either site, that run's message names which.

No platform-facts topic carries "win32 answers a delete-pending CREATE_NEW
with EPERM"; that page is human-edited, so the fact lives cited at
`CONTENDED_CREATE_ATTEMPTS` in `src/waitLock.ts` instead. A topic there would
be the better home.
