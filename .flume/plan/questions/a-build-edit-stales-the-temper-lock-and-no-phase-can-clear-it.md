# A build tick's own edit stales the temper lock, and no phase can clear it

`.temper/playbooks/engineering.ts` declares five members' `held.in` as
`input(import.meta.url, ...)` onto files **inside build's fence**:

| member | declared input |
| --- | --- |
| `comment-citations` | `tests/commentCitations.test.ts` |
| `doc-comments` | `tests/docComments.test.ts` |
| `page-anchors` | `tests/pageAnchors.test.ts` |
| `fix-ships-its-test` | `harness/judge.ts` |
| `export-earns-consumer` | `tests/exportConsumers.test.ts` |

So any build tick that edits one of the five moves a fingerprinted source and
the lock goes stale. `c34d9005e` (`build: state what the run reported in the
unnamed refusal`) did exactly that to `harness/judge.ts`, and the staleness is
standing on trunk now — `temper emit` has not run since.

## The measured reach is wider than the note reported

Probed this tick (linux, temper 0.0.31, Claude Code):

- A synthesized `PreToolUse` `Edit` envelope against `harness/judge.ts`,
  `src/gateRun.ts` and `tests/exportConsumers.test.ts` each returns
  **exit 0** — `Write`/`Edit` are not denied.
- The `PostToolUse` `Bash` row refuses `root.fresh` on **every** shell call,
  whatever it did, because — the edge's own text — "a shell tool's writes name
  no path in the hook payload, so this edge judges every source the lock
  fingerprinted rather than one file". Every call in this tick carried it.

So it is not "every build tick that edits `harness/judge.ts`": once the lock
is stale on trunk, every Bash call in **every** session and tick reports a
blocking error naming a remedy no autonomous tick can reach. The call's output
still arrives, so nothing is walled — the cost is per-call noise plus the risk
that an agent tries to comply and writes `.temper/`, which the fence reverts
its whole span for.

## What the corpus already settles

- **The note's second option is foreclosed.** "`.temper/lock.toml` enters
  build's fence for the emit alone" is refused by `spec-plan-build.md`, the
  `spec` row (`.temper/**`, author: human; autonomous phases never edit it).
  `3dbe6720c` ruled this for the sibling shape: "a fence amendment proposing
  otherwise is refused by that row rather than merely unproposed."
- **Dropping the pins loses on the ladder.** Retyping the five as
  `held: { review: ... }` moves a fingerprint check down to the sweep's read,
  which `engineering.md`, *Narration is the ladder's bottom rung* ranks
  against — the same ground `3dbe6720c` used to refuse relocating a clause to
  review. Not a live option.
- **The standing staleness itself needs no ruling**: one human or interactive
  `temper emit` clears it. That half is an operator action, not a question.

## What it does not settle

`.temper/harness.ts:20-22` sets `mode: "block"` with a stated reason:

> The guard refuses a hand edit to a projection (exit 2): warn mode's
> PreToolUse stdout never reaches the model, so only a deny does.

That rationale is about **projection drift on `PreToolUse`**. The edge
actually firing here is `root.fresh` on **`PostToolUse` `Bash`**, where stdout
*does* reach the model — this tick read every line of it. So the blocking
severity on this edge is a side effect of a choice made for a different edge,
and the comment does not cover it.

Whether temper 0.0.31 lets the two be separated is not answerable from here:
`root.fresh` is temper's own leaf, not an authored member —
`temper explain root.fresh` reports no such name in the surface. That is the
question.

## The options

1. **Separate the severity.** If temper exposes a per-edge or per-row
   severity, let `root.fresh` report (SessionStart `check` already injects it)
   without the per-Bash-call deny, keeping `mode: "block"` for projection
   drift. The pin stays at its current rung; the noise goes.
2. **Accept the standing obligation.** Keep everything, and the operator
   re-emits after any build tick that touches one of the five. The ladder
   argument favours this if option 1 has no lever; the cost is that the
   recurrence is structural rather than a one-off. No standing entry names
   one of the five — checked against the queue this tick — so nothing is
   scheduled to re-stale it; it returns on whichever later entry or sweep
   finding lands in those files, and each return is an operator interrupt.
3. **Narrow the inputs.** Point the five at something build does not edit —
   a projection, or a narrower artifact. Only viable where such a file exists
   and still holds the claim; `fix-ships-its-test` is held by the judge's
   code, so probably not for that one.

## Recommendation: probe option 1, fall back to 2

Option 1 is the only one that removes the recurrence without moving a check
down the ladder or editing build's own files. It needs one probe of temper's
surface, which is the operator's (the `temper` skill, `.temper/**`). If the
lever does not exist, option 2 is the honest resting state — and then the
`mode: "block"` comment should say that the source-dependency edge rides it
too, so the next reader does not re-derive this.

Either way, **clear the standing staleness first**: re-verify
`fix-ships-its-test`'s claim against `harness/judge.ts` (`c34d9005e` already
did, per its note — "the build judge: every `tests[]` line green on the merged
tree and red at the base" still holds verbatim) and run `temper emit`.
