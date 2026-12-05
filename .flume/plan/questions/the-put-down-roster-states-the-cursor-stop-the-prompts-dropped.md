# Does *A tick puts work down* state each phase's act, or the rule the acts satisfy?

Raised from the note on
THE-DERIVE-PROMPT-MOVES-ITS-CURSOR-ONLY-TO-THE-WINDOWS-SHA.

**The conflict.** `spec/harness.md`, *A tick puts work down* rosters the four
put-down acts and states derive's as "derive advances its cursor only through
the commits it finished" — an intermediate stop. `spec/harness.md`, *Plan
state as declared state* rules the opposite: "A cursor moves only to the sha
its window names, or stays where it stood", and "A choice among intermediate
stops is not offered, because the window's budget already sizes it to one
tick, and a narrower stop would reopen the choice that went wrong." Two
sections of one file, opposite rules for the same tick.

**Which side is stale, so this file need not ask.** The roster.
b82a56cd9 shipped the two-value rule into
`harness/prompts/plan-derive.md` and into the derive put-down act, because the
intermediate stop names, over a merge, a side-branch commit the cursor does
not descend from — and the slice-state gate's step-forward leg reverts the
whole tick for it. The roster is the copy that did not move.

**Why a question and not an entry.** `spec/**` is the human's maintenance
surface and no autonomous phase may edit it (`spec-plan-build.md`, the spec
row). Plan's only channel for a spec defect is this file.

## The fork

- **(a) Respell derive's clause** as the carry-forward: "derive carries its
  cursor forward unchanged". One line, and the roster stays.
- **(b) Drop the enumeration** and state the rule the four acts must satisfy
  — every phase's prompt names the act that phase takes at the threshold, and
  no act advances a cursor or a stamp past the sha its own window named.
  `spec-writing.md`, *The spec does not restate a sibling* rules the four
  acts the package's value: "The spec says the rule the artifact must
  satisfy; the artifact holds the value." Cost: a reader wanting derive's
  exact act reads the prompt, not the spec.

**Recommendation: (b)**, with (a) as the floor. The acts live in one record
in the package and are reworded freely there; the roster is a copy that can
only go stale, and it just did — silently, while every other copy of the rule
moved. Under (b) there is nothing in the spec for a prompt rewording to
falsify, and the rule the roster was leaning on is already stated whole one
section away.

## The package-side half has landed, and the gap is wider for it

`THE-PROMPTS-STATE-THE-CURSOR-RULE-IN-ONE-PLACE-NOT-TWICE-PER-PROMPT` shipped
at 91d2e6fd9: the derive put-down act now names the act alone — "commit the
entries you have derived, and carry `derivedThrough` forward unchanged" — and
every other copy of the rule inside the prompts points at the discipline
page's plan-state bullet.

So the roster in *A tick puts work down* is the last site on the tree
offering the intermediate stop. Nothing in the package contradicts *Plan state
as declared state* any more; the one sentence that still does is the spec's
own, and only a human can move it.
