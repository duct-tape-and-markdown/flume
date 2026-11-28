# Does the vitest JSON-reporter fact say why the second reporter is load-bearing?

`.claude/rules/platform-facts.md`, *vitest's JSON reporter can claim success
over a non-zero exit* is true as written: the report's `success` is computed
from the files that reported, the unhandled-error check sets the exit code
afterwards, and the remedy is to read the status beside the report and refuse
a success the exit contradicts.

What it does not state is the half that decides how a refusal is **spelled**.
Measured, vitest 2.1.9 — by the build tick for
`A-REPORT-EXIT-DISAGREEMENT-NAMES-WHAT-VITEST-REFUSED-OVER` and re-verified
here off the shipped case's own premise block: under `--reporter=json` alone
vitest's **account** of the error it refused over is in no field of the
report (every key checked) and on neither stream — both carry
`JSON report written` and nothing else. So a runner that follows the page as
written can refuse correctly and still name a disagreement and no site.

That is why `harness/vitestRunner.ts` now appends `--reporter=dot` behind the
JSON reporter on every spawn: `dot` is the quietest reporter that prints the
`Unhandled Errors` block, which lands on stderr where the refusal already
quotes the run. The measurement that makes that append load-bearing rather
than cosmetic lives in a code comment at that call site — the copy
`CLAUDE.md` says the harness should own instead, seen only by an agent who
already opened the file.

The section's expiry clause is narrow for the same reason. It names one
trigger (a vitest that folds unhandled errors into `success`, which retires
the status-beside-report read) and not the other: a vitest that prints the
block under the JSON reporter alone, which retires the appended reporter and
nothing else. The shipped case reds on that second trigger today, so the
signal exists and the page does not name it.

## Options

1. **Extend the section with the absence and the second trigger.** One
   paragraph: the account is in no field and on neither stream, so reading
   the status is enough to refuse and not enough to say what over; a second
   reporter puts the block on a stream. Then name both expiry triggers. The
   call-site comment shrinks to a pointer in the same commit
   (`engineering.md`, *Narration is the ladder's bottom rung*).
2. **Give the absence its own section.** It is a different claim about the
   same reporter — one is about the verdict, one about the account — and a
   section each keeps either expiring on its own trigger. Cost: two
   sections a reader must hold together, and the second has no meaning
   without the first.
3. **Leave the page and keep the measurement at the call site.** Only one
   runner needs it. Cost: the next runner — a consumer's, or a second
   harness runner here — re-measures it, and the comment is exactly the
   shape `CLAUDE.md` names as the page's job.

**Recommendation: 1.** It is one measurement of one tool taken in one sitting,
and the section already carries the exit-code half of it; splitting buys
independent expiry for a fact that is unreadable alone. The page's own posture
("cite the source, state the consequence, name what to do instead") is what
the missing paragraph supplies — as written, the consequence stops one step
short of the remedy the tree actually ships.

## Draft — appended to the standing section

> The report is also the wrong place to look for **what** vitest refused
> over: under `--reporter=json` alone the unhandled-error account is in no
> field of the report and on neither stream, which carry `JSON report
> written` and nothing else. So the status read above is enough to refuse and
> not enough to name a site, and a refusal that quotes the run needs a second
> reporter beside the JSON one — the quietest that prints the `Unhandled
> Errors` block, on stderr, writing no file of its own. Measured on vitest
> 2.1.9. This half expires on its own trigger: a vitest that prints the block
> under the JSON reporter alone makes the appended reporter dead weight, and
> the case asserting the absence off the real writer reds there.

Source: plan-inbox drain of
`.flume/plan/notes/A-REPORT-EXIT-DISAGREEMENT-NAMES-WHAT-VITEST-REFUSED-OVER.md`.
