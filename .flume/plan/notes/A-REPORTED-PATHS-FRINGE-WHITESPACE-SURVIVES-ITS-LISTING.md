# The declared side refuses a line break and not a fringe

Shipped at `oneLinePath` (`src/paths.ts`) as the entry named: one rule at the
reporting edge now quotes a path carrying whitespace at either end, so no
renderer was edited and every byte-shape pin held (full suite green, 2646).
The entry's measurement reproduced: `indentBlock` (`src/Prompt.ts`) trims
`/\s+$/` over the *whole block*, so a trailing space survives on an interior
line and dies only on the last one — ambiguous either way, which is why the
fix is the spelling and not the trim.

Finding for plan, adjacent and not mine to widen: `DeclaredPath`
(`src/PendingSchema.ts`) refuses `[\n\r]` and admits a fringe. The same
argument its own doc comment makes carries: the fence render
(`effectiveFenceLines`, `src/Prompt.ts`) "can neither quote nor escape what
it was handed", so a declared ` src/a.ts` renders `   src/a.ts` — one fence
line a tick reads as the indent plus a path, while the matcher enforces a
glob no real path matches, and the same string goes on to be a partition key
and a pathspec. `oneLinePath`'s spelling cannot reach that side by
construction. The fix there is the queue refusal the line-break arm already
is, extended to the fringe, with the producer told which file to repair
(`.claude/rules/engineering.md`, *Loud or nothing*). Behavior change at the
read of every entry file, so it wants its own entry rather than a quiet
widening here.

One judgement to record: the predicate is `/^\s|\s$|[\n\r]/`, so JS `\s`
decides the fringe — a tab, a vertical tab, and U+00A0 included. Deliberate:
every one of them is a byte a line's edges eat or a reader cannot see, and
narrowing to the ASCII space would be a second alphabet for the same defect.
