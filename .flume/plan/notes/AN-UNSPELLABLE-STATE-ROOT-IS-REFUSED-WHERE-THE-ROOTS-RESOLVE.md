# The refusal moved; naming its cause cost twelve doc copies

Landed as entered: `UnspellableStateRootError` at `resolveStateDirs`, ahead of
every other reading of the root and of any disk read; `renderPidClaim`'s own
refusal gone; the three cites re-homed.

Two things plan should know.

**The byte needed a home.** "Naming the offending byte" cannot come off a
boolean, and a second regex at the refusal site is the narrowed copy the entry
forbids. So `src/blockLine.ts` gained `blockLineOffender` (leftmost offender +
index) and `blockLineHolds` is now defined through it — one regex, two
readings, no way for them to disagree.

**A new exit-2 resolution cause is a thirteen-file edit.** The refusal is the
third cause of the resolution's exit 2, so it had to reach `cliHelp.ts`'s
`ROOT_RESOLUTION_USAGE_CAUSES` (whose `ROOT_RESOLUTION_ONLY_LEAD` also carried
a stale count, "the two refusals"), the driven per-verb suite in
`tests/cliHelp.test.ts`, and **twelve byte-identical copies** of one sentence
in `docs/CLI.md` — one per verb section, updated by sed.

That twelfth-copy edit is the finding. The help page renders its clause from
one literal (`ROOT_RESOLUTION_USAGE_CLAUSE`), and `docs/CLI.md` restates that
same clause twelve times by hand, held only by a test that checks each copy
*contains* each phrase (`.claude/rules/engineering.md`, *Derived state is
computed, never restated beside its source*). The pin catches a copy that
drops a phrase; nothing catches eleven copies drifting from the twelfth in
wording, and every future cause is another twelve-way sed. The shape of a fix:
the doc page points at the rendered clause (a generated block, or one shared
section every verb section links) instead of inlining it. Worth an entry
against `docs/CLI.md` + `src/cliHelp.ts`.

Tests landed in `tests/cliStateDirs.test.ts`, not `tests/cli.test.ts` as
predicted: that file already drives the real CLI for the sibling second-root
refusal.
