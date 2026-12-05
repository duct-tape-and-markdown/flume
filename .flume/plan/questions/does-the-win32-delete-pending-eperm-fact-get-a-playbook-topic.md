# Does the win32 delete-pending `EPERM` fact get a playbook topic?

Raised from the note on A-LOCK-ACQUIRE-READS-WIN32S-EPERM-AS-CONTENTION-NOT-A-WALL.

**The fact.** win32 answers an exclusive create over a name whose unlink has
not finished landing with `EPERM`, where posix answers `EEXIST`. Measured on
the `windows` lane, run 47425319445 (`EPERM: operation not permitted, open
'…\flume\ship.lock'`, which walled a merge stage and abandoned three finished
spans); libuv's mapping is nodejs/node#22208.

**Where it lives today.** A doc comment on `CONTENDED_CREATE_ATTEMPTS` in
`src/waitLock.ts`, carrying both cites. `CLAUDE.md`, *Source of truth* rules
that home wrong: "a code comment carrying one is a copy the harness should own
instead, seen only by an agent that already opened that file." The playbook
carries ~40 topics and none is this one; it would sit beside `win32-max-path`,
`win32-chmod`, `win32-long-cwd`, `win32-non-directory-path`.

**Why this is a question and not an entry.** The page and its topics are
projections of `.temper/**`, the human's maintenance surface
(`spec-plan-build.md`, the spec row) — outside both plan's and build's fences.
No autonomous tick can write the topic, so this file is plan's whole channel
for it.

## What the corpus settles, so this question need not re-ask it

- The fact is cited, not remembered — a lane run and an upstream issue
  (`collaboration.md`, *External facts are cited or probed, never remembered*),
  so nothing here is owed a probe first.
- The page *is* the rung for this class: an external fact has no type and no
  test (`platform-facts.md`'s own lead), so "promote it above prose" means
  "move it to the page", not "pin it".

## The fork

- **(a) Add the topic**, and shrink the site's comment to a cite of it
  (`engineering.md`, *Narration is the ladder's bottom rung* — the promoting
  change shrinks the prose it supersedes). Cost: one more page in the
  playbook, and the two cites move with it.
- **(b) Leave it at the site.** The fact has one consumer today — the lock
  acquirers — and a reader who needs it is already in that file. Cost: the
  next agent writing an exclusive create anywhere else rediscovers it, which is
  the cost the playbook exists to stop, and the queue already carries a second
  site (AN-EPERM-FROM-THE-LOCKS-HOLDER-PROBE-IS-CONTENTION-NOT-A-WALL) and now
  a third, outside the wait locks entirely: the stake the tip and entry claims
  take runs the same `wx` create over the same guard files and throws on that
  errno (BOTH-GUARD-ACQUIRES-READ-AN-EXCLUSIVE-CREATES-EPERM-AS-A-LOST-RACE).
  So the premise of (b) — one consumer, already in that file — no longer
  holds on this tree.

**Recommendation: (a)**, titled so the pair reads off the name — the topic's
consequence is "an exclusive create's lost-race answer is `EEXIST` *or*
`EPERM`, and only a retry tells an `EPERM` from a wall", which is what a
future acquirer needs before it writes `flag: "wx"`.

## The structural half, worth ruling once

A fact a CI lane teaches an autonomous tick has no route to the playbook at
all: build may cite it at the site it paid for it, plan may open a file like
this one, and neither may write the topic. If the answer to the fork is (a)
every time, the rule that says so — who moves a lane-earned fact onto the
page, and when — belongs on the page beside the facts.
