# The hold-back now takes the same switch the refill policy does

Shipped at the composer: `harness/chain.ts` builds the `InboxOnTip` thunk
behind `inboxEnabled` (the same `windows.some(... INBOX_PHASE)` read build's
`shouldRefill` already took), so a declaration enabling no drain answers
`false` whatever its tip holds, and the wake set still names no slice.
`harness/handoff.ts` states the narrowed contract at `InboxOnTip` — read as
"is a wave worth holding back", never "does the tip carry a record".

Observed while there: `inboxEnabled` now has two readers at that factory
(the refill declaration and this thunk). Both are one-line reads of the same
derivation, so nothing is restated yet — but a third reader is the point at
which "the inbox slice is enabled" wants its own named derivation rather than
three sites each spelling the window scan. Not filed; debt worth one line if
the sibling family grows.

Also noted: this is the second entry in two ships against *The phases*'
operator-record paragraph where the mechanism existed and the switch was
missing from one half of it (`af6cf8196` was the refill half, this is the
wake half). Both halves are now gated on the same read, so the paragraph's
"the declaration carries no other switch" sentence is mechanically true on
both surfaces. Nothing else in that section reads `slices.enabled`, so I
believe the family is closed; a sweep lens over "a policy the spec scopes to
a slice" would be the mechanical way to know, and plan may want to weigh
that against the standing-lens cost.
