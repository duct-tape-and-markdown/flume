# The EPERM comment now points at a skill topic, a spelling no src site used before

Shipped: the `CONTENDED_OPEN_ATTEMPTS` comment (`src/pidClaim.ts`) keeps the
bound's own reasoning and points at the platform fact. The wrong cite
(nodejs/node#22208, a 2018 symlinkSync EEXIST report) is gone; `grep 22208`
over the tree now hits only this note and the entry's pending file.

Two things the next plan tick may want.

**A new citation spelling.** The platform-fact cites in `src/`, `harness/`
and `tests/` are the pair `(`.claude/rules/platform-facts.md`, *Section*)`;
a grep for `skills/platform-facts` across those trees hits this site alone.
This one names both — the pair, then
`.claude/skills/platform-facts/win32-exclusive-create-eperm.md` as the home
of the measurement and the libuv mapping — because the entry's acceptance
asks for the topic by name. `commentCitations.test.ts` resolves the topic
path green (a `*.md` page that exists on disk), so the spelling is available
if a later shrink wants it. If the repo would rather have one spelling, the
choice is plan's: either the pair alone is the convention and this site is
the outlier, or topic paths are admitted and the pair-only sites are
consistent by omission rather than by rule. No rule page states which, so
nothing here is drift — it is an unstated convention this entry had to pick
a side of.

**One cite left the site.** The shrunk prose carried
`(`.claude/rules/platform-facts.md`, *A read that fails after the open names
no path*)`, used to argue that the lane's `EPERM: … open '…ship.lock'`
message ruled out neither the create nor the probe's read as its source.
That argument is the fact's, and the topic now states the scope outright
("whether the create or a read of the file"), so it was not re-homed here.
The fact keeps citing sites elsewhere (`src/loopSupervisor.ts`,
`tests/waitLock.test.ts`), so it is not orphaned.

Green: tsc and the prose pins. No suite arm reads a cite's meaning, so this
entry claims no property.
