# The subject-order pin got its own case, and the family gained an ordering handle

The entry predicted the absorbed-pick case. It landed as a new case in the
same describe instead, for two reasons worth the next tick's attention.

1. A pin line buys a title, and the absorbed case's title is its own claim
   (the carry onto a moved tip). The sequence claim needed a title that says
   it.
2. Over two tags, a relative comparison alone leaves the rejected alternative
   (a sorted subject) red only when the race happens to finish out of sorted
   order — green half the time, which is a flaky pin, not a pin. So the new
   case *arms* the finish order from the agent side: SUBJECT-A's body waits on
   the engine's own `... is done; N span(s) waiting on the ship lock` line for
   SUBJECT-Z before it commits, so the pick order is deterministically the
   reverse of the sorted spelling. Neither side of the equality names an
   order; the arming is asserted as `picked != sorted(picked)`, which names
   none either. Probed: with `shippedTags` sorted at the join site
   (src/pendingLedger.ts) the case reds 3/3; unmutated it passes 4/4, and the
   whole family plus `pnpm test` are green.

That arming needed `batchedWave` to hand each agent body the engine's log
lines so far (second argument, existing bodies ignore it). It is now the
family's one handle on handover order, and the line it keys on is narration
the engine writes in `offerAttempt` (`src/waveMerge.ts`) — the only observable
of queue order a fixture has. If that sentence is ever reworded, this case
blows its wait and says so rather than passing vacuously, but it is a test
reading engine prose: a reported fact for handover order (a queue sequence on
a surface a chain can read) would retire the dependency. Not filed as an
entry — one fixture is not yet a consumer.

The absorbed case's set-reading comment now says which sibling holds the
relative claim, so it no longer reads as "the sequence is unholdable".
