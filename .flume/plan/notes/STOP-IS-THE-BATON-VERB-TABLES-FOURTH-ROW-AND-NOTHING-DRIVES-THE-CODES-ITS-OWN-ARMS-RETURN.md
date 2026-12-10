# stop joins the baton-verb table, and its 74 is denied at its own leaf

Shipped as pins-only, as the entry read it: both of `stop`'s prose copies
already named 0, 2 and 74, and the equality is green in both directions on
the first run.

Two things the next tick may want.

**The denial could not be shared.** The three standing verbs take their `74`
through one `denyDirectory(awakeDir(stateRoot))` armed after every clean arm,
because each of them reads or makes that directory. `stop` reaches none of
the state under the root but the flag it writes, so its arm denies
`stopFlagPath` instead — which is also what its own two copies say the row
is about ("a directory standing at that path walks past every stat above
it"). The table is therefore the four verbs' page reads plus two denial
shapes, and the verb list split in two: `BATON_VERBS` (all four, for the page
equality) and `PHASE_VERBS` (the three the awake-flag denial reaches). A
fifth baton verb would land in one or the other, never both.

**Ordering is load-bearing and only narrated.** `stop`'s arms run last,
after the awake-flag denial, because `wake` reports a standing stop flag on
its own success line (`standingStopClause`, `src/cliBaton.ts`) — so driving
`stop` first would put a flag under `wake`'s clean arm, and driving it
between the clean arms and the denial would put a *directory* there. Both
would still have been green here, since `wake`'s evidence is a prefix, but it
is a coupling nothing mechanical holds; it is a comment at the site. If a
baton verb ever gains a read of another's leaf, this block's arm order is the
thing that breaks silently.

Also retitled the describe from the three verbs' names to "the baton verbs",
so a fifth member does not re-open the title; both case titles still spell
the four, since the pins buy exactly those strings.
