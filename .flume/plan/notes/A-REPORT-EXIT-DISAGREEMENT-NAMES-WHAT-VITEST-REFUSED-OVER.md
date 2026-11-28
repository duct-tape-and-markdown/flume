# The account reached the stream; the quote was cutting it off

Shipped as planned: every spawn `vitestRunner` makes now appends
`--reporter=dot` behind the JSON reporter, which puts vitest's
`Unhandled Errors` block on stderr, where `lastOutput` already quotes it.

**The entry's files were one short.** Appending the reporter alone does not
meet the acceptance. Measured here, vitest 2.1.9: one unhandled rejection is
2390 characters of stderr — the `Error: ...` line in the first 100, the
`This error originated in "<file>"` line in the last 500, and ~1900 of
stack frames between them. `quoted` (`harness/toolRun.ts`) kept the last
2000 only, so the refusal named the site and dropped the error. It now keeps
1000 characters of each end with the drop counted between them, which is the
shape every refusal in both shipped runners quotes through, not just this
one. The field case (31 timeout errors) is the same shape larger: the head
names the first error and its frame.

**A rules edit nobody can make from a build tick.**
`platform-facts.md`, *vitest's JSON reporter can claim success over a
non-zero exit*, states the contradiction but not what is missing beside it:
under `--reporter=json` alone the unhandled-error account is in **no field of
the JSON report** (checked every key) and on **neither stream** — both carry
`JSON report written` and nothing else. That is why a second reporter is
load-bearing rather than cosmetic, and the section's expiry condition should
say so.

The new case asserts that absence off the real writer before driving the
runner, so a vitest that starts printing the block under the JSON reporter
alone reds there — the signal that the appended reporter can go. The
negative is over whole streams on purpose: "the account reached neither
stream" is a claim about the whole artifact.
