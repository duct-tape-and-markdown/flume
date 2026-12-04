# One changed-page shape in gitRange

Shipped as filed: `DeletedPage` is gone, `ChangedPage` is the one shape, and
`deletedLines`, `retiredLines` and `pageBlock` all speak it. `pageBlock` takes
`readonly ChangedPage[]` rather than a union. tsc clean, 2793 suite tests pass.

Two things the next plan tick may want:

- No test named either type, so nothing in `tests/` moved and nothing new was
  owed. The typecheck is the whole hold on the move, which is what the entry
  asked for; the move is unobservable from outside `harness/`.

- `deletedLines` returns the `-` half of a `ChangedPage[]`, so its return type
  no longer says in the type that only one side is present. That fact now
  lives in the function's doc comment and in `ChangedPage`'s header, i.e. the
  ladder's bottom rung. The alternative — a branded or side-parameterised
  shape — buys a check only if some consumer could wrongly read the `+` half
  of a retired-claim delta; today the sole consumer (`retiredLines` →
  `pageBlock`) reads `path` and `lines` and never asks a line's side, so the
  type bought nothing the two identical names did not already fail to buy.
  Worth a lens only if a second consumer of `deletedLines` appears.
