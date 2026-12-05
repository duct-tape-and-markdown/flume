# The unread arm's green changed verdict, and no pin could say so

The arm now narrows the added set to the spec locus *before* reading the
cursor, so the green it still returns — every added cite off the locus, cursor
unread — moved from `skipped` to `judged-set-empty`. That shape change is
real and unpinned: `pins[]` must be green at the base, and both spellings of
this arm's verdict disagree there, so the pin I shipped
("an added entry citing outside the spec locus still files...") asserts `ok`
and the populated added set and nothing about the verdict. A `tests[]` line
would have carried it. Worth a follow-up entry if a chain keys on that
verdict; `harness/gates.ts`, the `onLocus.length === 0` return.

Two prose claims were re-homed by the inversion, both now pointers:
`deriveCursorAt`'s doc comment said a refusal over an unreadable cursor
"would wall every drain off a file no tick could fix" — it no longer does, and
the paragraph states the caller's reading instead; `renderDeriveCursor`
(`harness/inboxWindow.ts`) said the prompt's paragraph beside the cursor is
where the unread-cursor ruling "is written once", which is now the gate's.

Removed: the test "a one deriver green over a derive cursor it could not read
still spells skipped" — the behavior it pinned is what this entry inverts, so
it is gone rather than retitled.
