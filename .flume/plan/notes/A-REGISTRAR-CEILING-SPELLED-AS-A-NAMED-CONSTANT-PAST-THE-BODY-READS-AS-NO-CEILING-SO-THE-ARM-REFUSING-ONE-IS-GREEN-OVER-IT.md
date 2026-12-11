# The body's slot is the only ambiguous one, and a left-to-right count gets it wrong

The widened read names two real sites, both in `tests/Prompt.test.ts`:
`CAP_PAST_EXIT_BUDGET_MS` (20_000) and `DECLARED_GRACE_BUDGET_MS` (30_000),
each a declared per-case ceiling *under* `SPAWN_BUDGET_MS`. Dropped rather
than priced into the wrapper module: the arm's own ruling reads a sub-budget
per-case ceiling as "the flake the budget exists to stop, handed back per
case", and pricing them would have put two one-case numbers in the lane's
shared home and broken the `budgets.size === 1` / arms-set pins. Both cases
now name `SPAWN_BUDGET_MS` like their 40 neighbours; the paragraphs that
declared the tighter numbers went with them.

`tests/cliHelp.test.ts` needed no edit — the 600_000 hook the entry predicted
was already retired by eb7e46270 (the exit-code drive entry), so that seam
closed itself.

Worth knowing: the first widening I wrote counted positional slots
left-to-right, and it reported **every** `probeSurfaceCase` case in
`tests/bin.test.ts` — that helper spells `it(title, async () => …)`, so a
by-name title sat in the slot a count reads as the body and the arrow sat in
the slot it reads as the timeout. The read now resolves the body slot first:
a written-out arrow or function expression is the body wherever it sits, and
only with none written out is the first could-be-a-name argument the body.

Same ambiguity, second home: `registrarsIn` still reads a title as "argument
0 if a string literal", so a by-name title falls into `body` and its
identifier joins the reach set the spawn and wait scans walk. Harmless today
(it adds a name that reaches nothing), but the two reads now disagree about
which argument is the title — a candidate for one shared `argumentRoles`
read if a third consumer appears.

The arm's title changed with its body: it refuses a named ceiling now, so
"carries no numeric timeout" became "carries no timeout of its own".
