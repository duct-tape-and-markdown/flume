# The phrase delta reads a moved posture line as a changed phrase

Source: interactive session, from a temper report (temper sweep tick 4497df6c).

The sweep window's phrase delta (`changedLines`, `harness/gitRange.ts`) diffs
each declared posture page on its own path. A line moved word for word from one
posture page to another therefore renders as `-` on one page and `+` on the
other, or as `+` alone when the old page left `posturePages` in the same
window: a split or rename of a page renders every line as added. Under the
first-noting rule, every standing violation of every moved line then files as
an entry in one rotation.

Per: `spec/harness.md`, *The sweep procedure*: "A rewording that changes
nothing a phrase requires changes no phrase." A word-for-word move changes no
phrase, so a window that lists it as changed overstates the ruling. temper's
sweep avoided the flood only by the agent's own judgment ("every other topic
moved verbatim"). The window handed it every line as changed.

Shape of the fix (recommendation, build's call):

- Compute the delta over the page set rather than per path. A line added on
  any posture page cancels against the same line deleted from any posture page
  in the window, as a multiset match after trimming whitespace.
- The deleting side must include pages that left the set inside the window.
  The current declaration doesn't name them, so either read `posturePages`
  from the declaration at the cursor, or treat files the window deleted or
  renamed (`--diff-filter=DR`) as candidates for the deleting side.
- `git diff -M` is not enough: it misses a split, where one page becomes many.

Test it would have caught: a window whose cursor..HEAD moves a section of
`rules/posture.md` verbatim into a new `rules/posture-b.md` (both declared),
and one that deletes the old page and declares the new one. Neither renders a
phrase-delta block for the moved lines. One reworded line in the move still
renders as changed.
