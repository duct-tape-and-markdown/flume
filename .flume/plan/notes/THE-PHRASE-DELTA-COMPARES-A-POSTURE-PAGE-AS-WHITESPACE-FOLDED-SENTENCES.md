# The phrase unit is a folded sentence, and what rides with it

**A heading joins the sentence after it.** The spec's cut is "after each
sentence's closing punctuation", and a markdown heading carries none, so
`# Posture` folds into the first sentence of its section. Editing a heading
therefore reports that sentence too, and a sentence moved under a different
heading pairs with nothing. Faithful to the ruling and never a missed change,
but it costs precision on pages whose headings churn — most of the window
fixtures had to drop their `# One` lines to state a one-sentence claim. If the
corpus wants headings as units of their own, that is a spec sentence, not a
build call.

**`changedLines` lost its last cross-module consumer and is now
module-private** (`harness/gitRange.ts`), as the entry predicted. The
retired-claim delta still reads it through `deletedLines`, so the line unit
has exactly one reader and the sentence unit exactly one.

**Where the mechanism landed.** `cancelMoves` is unchanged and now serves both
units: each page's own delta is computed first (a diff for lines, a multiset
of sentences at the two revisions for phrases), then the set's moves cancel
across pages. Feeding whole pages into the pairing instead was the shape I
rejected — a sentence one page lost pairs against a copy a second page holds
*unchanged*, and the deletion gets reported against the page that never
touched it; the doc comment on `changedSentences` states that.

**Cost.** A sentence delta is two `ls-tree` reads per range plus one
`git show` per touched page per revision, against one `git diff` per page
before. Posture corpora are small; nothing here is bounded by a budget line,
and the whole block still renders whole.
