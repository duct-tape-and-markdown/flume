# The judges' base-red leg says nothing about collection, and the tree now does

`spec/harness.md`, *The judges* rules the red-suite leg in one sentence: "A
merged suite red only in files the span never touched is re-run at the base;
failing there too, the judge refuses with `base-red` rather than blaming the
span." Any base failure reads as enough.

The tree is narrower, as of `fa62fa32e` (`harness/judge.ts`:544-553, 584): `base-red` is ruled only on base failures
the runner reports **collected**; a base run that failed only over files it
never loaded rules `suite-failed`, carries those failures on the verdict, and
names what would not load instead of claiming those files ran green there.

The sentence beside it, for the per-line leg, already says exactly this about
collection — "A base run that never collected the file carrying a line
answered nothing for it" — so the corpus holds the ruling, in one of its two
legs.

**Why it matters.** The shipped narrowing is entailed by
`.claude/rules/engineering.md`, *A green verdict is proven non-vacuous*, which
was the shipping entry's `per`, so nothing was invented. But a later tick
deriving the red-suite sentence as written re-argues for ruling `base-red` off
every base failure, which is the behavior that let an unloadable base read as
a green one.

**The fork.** Which half moves?

- **Sharpen the sentence** (recommended): say of the red-suite leg what the
  per-line leg's sentence already says — a base failure proves the base red
  only where the runner collected it, and a base run red only over files it
  could not load refuses without claiming anything about them. One sentence,
  no new vocabulary, and the two legs stop reading differently about the same
  fact.
- **Leave it, and revert the tree.** Rules `base-red` off any base failure
  again, which means an uncollected-only base run blames the base for files
  nothing there ran.

`spec/` is the human's lane — plan cannot edit it.
