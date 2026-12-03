# The blank-line cut landed; the sibling test's fixture lost its blank line too

The retitle the entry called for went further than the title. The old case
titled "every run of whitespace folded to one space" carried a blank line in
its fixture, so after the cut it was exercising two arms at once — the
intra-piece fold and the new blank-line cut — while claiming only the first.
It now reads `harness/sentences.ts`'s fold arm alone (a wrap, an indent, a
CR), and the blank-line cut has its own case, so each title is the claim its
body asserts (`.claude/rules/engineering.md`, *A green verdict is proven
non-vacuous*).

Observed while checking consumers: `changedSentences`
(`harness/gitRange.ts`) compares each page's sentences as a multiset, so the
cut's new, smaller units pair off the same way — the 83 cases in
`tests/harnessWindows.test.ts` stayed green untouched, as the entry predicted.

One shape the new rule still fuses, and the spec sentence sanctions it: a
heading with no blank line after it, `"## A heading\nA ruling."`, is one
phrase. Markdown's own renderers want the blank line, and this repo's pages
all carry it, so nothing on the declared set hits it today. Not filed — the
spec cuts at a blank line and only there; if a posture page ever lands a
tight heading, the finding is against that sentence, not against the unit.
