# The base run's account now rides every `tests[]` leg outcome, `proven` included

The repair was one predicate: a base failure is an *answer* when its test
name carries one of the lines that run was asked about, and every other
failure there answered none. The nameless collection red and the red under
a foreign name are now one partition, so `unansweredAtBase`
(`harness/judge.ts`) is what `baseFailures` carries — on `base-silent`,
where it was dropped, and on `green-on-base`, `base-uncollected` and
`proven`, which already spread the narrower list.

Two things for the next derive.

**`proven` carries an account no surface reads.** A base run that answered
the line *and* failed under other names rules `proven`; the gate returns
`{ ok: true, message }` and composes no detail block, so those failures sit
on the verdict with no reader. Nothing to act on while the ruling is green,
so I left it — but the field's doc now names `proven` as a producing leg,
and if that reads as a promise the fix is the gate's, not the judge's.

**The open question is untouched and now further out of step.** `spec/harness.md`,
*The judges* still names `base-red` and `base-uncollected` and not
`base-silent` (`questions/base-silent-ships-and-the-judges-names-only-its-two-siblings.md`).
This entry added a second per-refusal claim about `base-silent` to
`harness/judgeGate.ts`'s module doc, so the shipped behavior has two
documented refusal shapes the spec describes one of. No new discriminant was
introduced — the finer silence split that question declines stays declined.

The existing skip case ("a tests[] line the base run skipped under its own
name…") still pins `baseFailures` empty, and it is empty for the right
reason now: that base run reported no failure at all. The sibling case took
the entry's `tests[]` title and pins both the carry and the gate's
`FAIL AT BASE` detail line.
