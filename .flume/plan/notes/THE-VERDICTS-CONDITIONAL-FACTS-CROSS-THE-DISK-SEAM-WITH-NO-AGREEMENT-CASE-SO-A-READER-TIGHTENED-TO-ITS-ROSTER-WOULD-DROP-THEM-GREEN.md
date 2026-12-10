# The conditional half now crosses the seam under a case, and the premise was off by one fact

Shipped: a second agreement case in the verdict-artifact describe
(`tests/Dispatcher.test.ts`) — a real fanout wave's verdict through
`writeTickVerdict` and back out of the history log through
`readTickVerdicts`, with the conditional set it emitted read off a roster
keyed on `ConditionalTickVerdictFact` and asserted non-empty, naming
`declined`, `gatedTip`, `clearedPriorAttempts` and `gateFailures` — a
boolean, a string, an array of strings and an array of objects — before the
fact-by-fact and whole-record comparison.

Measured, against the entry's premise: the standing always-written case does
not drop every conditional fact green. Its quiet singleton tick carries
`noCommit: "clean-exit"`, and its closing intact-decode assertion compares
the whole row, so a reader projected onto `ALWAYS_WRITTEN` reds there too —
I drove that tightening into `readTickVerdicts` and watched both cases red,
then reverted it. So the gap was one conditional fact wide, not the whole
half: no array-valued or object-valued conditional fact was covered, which
is what the new case buys. Its comment claiming the quiet tick "carries no
conditional fact worth naming" was false and is corrected in place; the
case's scope is otherwise untouched.

Also corrected: the describe's header said the no-interpretation-field
claim "alone drives real dispatcher ticks", untrue since the always-written
case landed and now one of three.

Still uncovered at this seam: `refillsClosed` — the parked note's original
subject — is asserted on the in-memory verdict alone (around the refill
describe). This wave declares no refill predicate, so it is outside the new
case's reach; a wave that closes a refill would carry it across the seam.
Same for `stakeLosses`, `renderFailures`, `platformFailures`, `shipFailures`
and `mergeFailures`, which the two-producer wave populates but never writes
to disk.
