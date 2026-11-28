# Does a posture page the range only moved lines within arm the whole sweep domain?

`spec/harness.md`, *The sweep procedure* states the frontier's second rule:

> A commit that touches a posture page puts the whole domain in it, because a
> changed phrase has been applied to nothing yet, and the window carries the
> lines each touched page changed.

The trigger is *touches*; the rationale is *a changed phrase*. Those came apart
when `A-VERBATIM-MOVE-WITHIN-THE-POSTURE-PAGE-SET-CHANGES-NO-PHRASE` shipped.

**Verified on the tree this tick.** The arming is read off the touched-page
union alone — the frontier listing arms every tracked file the domain globs
name whenever the range touched any declared posture page. The phrase delta
beneath it is read off `changedLines`, which now cancels, by multiset across
the whole handed set, any line one page lost and another gained word for word.
An empty delta renders `(none)`.

So a range whose only posture-page edit was a verbatim move between two
posture pages renders the whole domain armed, under a banner saying a touched
page *is* a phrase delta, above a phrase delta that states no changed phrase.
The last arming this repo paid was 147 domain modules, opened and settled over
four sweep ticks; this one would be paid for a phrase nobody changed.

Both of the section's other sentences point away from its trigger: the
rationale clause ("applied to nothing yet" — a move applies nothing new), and
the routing bullet ("A rewording that changes nothing a phrase requires
changes no phrase"). The trigger as written is what stands.

## Options

1. **Narrow the trigger to a changed phrase.** The arming reads the phrase
   delta the window already computes rather than the touched-page union: a
   non-empty delta arms the domain, an empty one arms nothing. A line moved in
   from, or out to, a page outside the declared posture set still arms — only
   the handed set cancels, so an arrival with no matching departure is an
   addition and a departure with no arrival is a deletion. Cost: the arming
   becomes downstream of the cancellation, so a defect in `cancelMoves`
   silently *under*-sweeps where today it over-sweeps. Loud-or-nothing cuts
   the other way here, and the move cancellation's own cases are what bound it.
2. **Keep the trigger and make the banner honest.** The listing says the
   domain is armed because a posture page was touched, not because a phrase
   changed, and the tick reads the delta to find there is nothing new to
   apply. Cost: the rotation is still paid in full, and the tick's own reading
   is where the saving would have to be — prose asking a tick to notice, which
   is the bottom rung.
3. **Leave both.** A verbatim move between posture pages is rare, and
   over-sweeping is the safe direction. Cost: each one costs a rotation, and
   the discrepancy between banner and delta is the kind a later tick re-files
   as a defect, as this note did.

**Recommendation: 1.** The sentence's own rationale is the thing worth keeping
— the domain is armed because a phrase has gone unapplied — and the trigger is
a proxy for it that the cancellation made separable. Option 1 is also the only
one that spends nothing: the delta is already computed before the listing is
rendered. If the under-sweep risk is the deciding worry, 1 with the delta's
cancellation pinned at the retired-claim side as well
(`A-CLAIM-MOVED-BETWEEN-LOCUS-PAGES-IS-RETIRED-FROM-NEITHER`, filed this
tick) closes the half that had no case.

Either way this is a spec edit: the trigger is stated as *touching*, so
narrowing it from a build tick would ship behavior the cited sentence
contradicts.

Source: plan-inbox drain of
`.flume/plan/notes/A-VERBATIM-MOVE-WITHIN-THE-POSTURE-PAGE-SET-CHANGES-NO-PHRASE.md`.
