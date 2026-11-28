# The help pages now read the layout off the engine

All 23 `.flume` spellings in `src/cliHelp.ts` interpolate through an
`underRoot` composer plus a named vocabulary (`AWAKE_FLAG`, `HELD_DIR`,
`HELD_MARKER`, `STOP_FLAG`, `LOOP_LOCK`, `RUN_END`, `VERDICTS_LOG`,
`CHAIN_MODULE`). Byte identity verified by dumping `HELP_TOP` and every
`helpPageFor` page before and after: `cmp` clean. Full suite green.

Wider than the entry's count, deliberately: the pages also stated entry names
bare, with no root in front — the verdict history (`flume log`, four sites),
the supervisor pidfile (`flume status`, four), the rendered-prompts dir
(`flume render`), and `<flumeDir>/stop`. Each is "an artifact name under it
that the help pages state", so each comes off `STATE_ROOT_NAMES` too, through
the `_NAME` consts. `DEFAULT_PENDING_REL` stayed out as the entry ruled; the
reason (host-joined, so win32 spells a page's `plan/pending/` with a
backslash) is cited at `underRoot`.

Two for derive:

1. **`docs/CLI.md` spells `.flume` 35 times, and nothing reads them against
   the engine.** Same restatement one surface over, out of the sweep's
   consumer-restatement lens because the page is prose, not a chain. It is
   pinnable per `engineering.md`, *Narration is the ladder's bottom rung* — a
   page stating what a shipped interface does may be pinned against that
   interface — so a pin resolving its state-root spellings against
   `STATE_ROOT_NAMES` is available, unlike the help pages' own, now the
   engine's by construction.

2. **Nothing reds if a literal comes back.** The entry claimed no property
   and I added none: the typecheck plus existing byte-shape pins hold today's
   move, but a page re-introducing `.flume/stop` next tick is green. Decidable
   form: a pin over `src/cliHelp.ts`'s source asserting no `STATE_ROOT_DIRNAME`
   or `STATE_ROOT_NAMES` value appears there as a literal — prose against the
   program, inside the carve-out. One entry if plan wants the rung.
