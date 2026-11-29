# The two arms now read the resolution's answer, and a third makes the property decidable here

Both `a state root no block line can state` arms are driven with the operator's
value and assert against `resolve(value)`: the quoted root, the byte index
(read out of the resolved string, never a literal), and both non-vacuity legs,
which now hand a root back that `resolve` is identity on. Simulated against
`path.win32` with a drive-prefixed cwd: index 11 for all three arms, matching
run 46215905569's report.

The entry named two arms; I added a third carrying the `pins[]` line, because
the two it named cannot discriminate on posix (`resolve` is identity on a
rooted posix path) and a pin whose only proof is a lane run is a pin this host
reports green over nothing. The third arm is driven with
`/srv/other/../dock ` — a value `resolve` rewrites on *every* host, folding
away a segment and moving the fringe byte's index from 18 to 9 (posix) or 11
(win32) — and asserts the message quotes the resolved root and neither the
typed spelling nor the typed index. So the property is now proven on the
default lane, with the windows lane a second host rather than the only one.

The two negatives in that arm are narrow spellings against the engine's own
one-sentence message, not a scan of a whole rendered artifact
(`posture-sweep.md`'s negative-assertion lens): each names an exact string the
message must not hold, and the arm first pins that the resolution moved both
the string and the index, so neither negative can pass by the two spellings
having collapsed.

Not touched: the integration arm in the same describe
(`a verb handed an unspellable state root exits 2 …`) composes its root from a
real repo dir, already absolute, so `resolve` is identity on it on both hosts
and the lane reported it green. It is still exposed to the 8.3-short-path fact
(`platform-facts.md`, *`tmpdir()` can return an 8.3 short path git never
spells*) as every scratch-repo case is; nothing new.
