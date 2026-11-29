# The contract-touching stop fires only after the wave that shipped it

Source: interactive session, operating the loop.

`spec/loop.md`, *One tick is one fresh process*, now says a ship that closes a
path by which the engine executes or spawns what it should not ends the run,
because a refilling wave keeps that path open for every entry it still admits.
The package's mechanism is `stopAfterContractTouchingShip` in
`harness/handoff.ts`, called from `defaultHandoff(result)`. A handoff receives
the tick's result, and a fanout wave returns its result only when the wave
ends. So the flag lands after the wave drains, exactly the window the rule
exists to close. A stop flag written mid-wave does end it: the wave reads the
flag at every freed slot.

Observed 2026-11-29: `A-GATE-DEADLINE-LOSES-THE-INVOCATION-WHETHER-OR-NOT-ITS-CHILD-HAS-EXITED`
(marked `contractTouching: true`) shipped at 01:47Z as 56672bf7. No
`.flume/stop` existed afterwards while the wave kept refilling. The operating
session wrote it by hand.

What a fix needs: the stop has to be written when the marked span ships, not
when the wave reports. The engine reports a ship per span as it happens (the
merge stage's ship commit), and the harness needs a surface that fires there.
Either the engine gains a per-ship hook the harness can mark from, or the wave
reads the shipped entry's mark itself; which is the engine-boundary question
(`engine-boundary.md`: the engine reports facts, chains own interpretation).

Test it would have caught: a wave that ships a marked entry and still has
pickable entries admits none after the ship.
