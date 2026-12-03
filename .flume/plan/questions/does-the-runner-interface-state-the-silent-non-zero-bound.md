# Does *The runner interface* state the bound the silent non-zero refusal added?

`spec/harness.md`, *The runner interface* closes its script-runner paragraph
with one sentence on exit status:

> Exit status is not the verdict; the report is.

`f6c88ea4f`'s sibling ship (`a5b397f7a`, `build: refuse a declared command
that exited non-zero reporting nothing`) added a bound that sentence does not
name: a declared command that exits non-zero having stated **nothing** — no
answer, no failure — is refused naming both streams (`harness/scriptRunner.ts`,
the `run.status === 0 || answers.length > 0 || failures.length > 0` guard).

The sentence is still true as written, which is why this is a question and not
a defect report: the status overrules nothing a report *states*, and
`tests/harnessRunner.test.ts:2051` ("a non-zero exit carrying a complete
verdict set is not a failure") pins exactly that. What changed is that the
sentence is the section's whole account of how the shipped script runner treats
exit status, and it is no longer whole.

**Checked first:** the module header (`harness/scriptRunner.ts:8`-`:15`)
already states the full bound in prose — "What the status bounds is a report
that states *nothing*" — so the fact is narrated at the code. `spec/harness.md`
names no other place where a runner's exit status is ruled on. No standing
entry or question touches it (queue and index, this tick).

## The options

1. **Carry the bound.** One clause on that sentence: the status bounds a report
   that states nothing. The section already describes the shipped script runner
   in this much detail (its default reader, its no-name failure line), so the
   clause is in register. Cost: one human edit.
2. **Leave it.** Read the sentence as ruling on *verdicts* only, and the
   refusal as a well-formedness check on the report that the contract need not
   name. Cost: the next reader of the section — a derive tick, a sweep lens, a
   consumer writing its own runner — derives "exit status is never read" and
   files against the shipped refusal as unspec'd behavior.

## Recommendation: option 1

`spec/` states current truth (CLAUDE.md, *Source of truth*), and this is the
section a consumer reads to learn what the shipped script runner does with a
status. The honest spelling is the module header's, one clause long. Option 2's
cost is paid by whoever next reads the sentence as complete, and the sentence
gives them no signal that it is not.

The edit is the human's — `spec/**` is outside every autonomous phase's fence.
