# The import scan's account is arithmetic, not a widened pattern

`importsOf` became `importAccount` (`tests/examples.test.ts`): it hands back
`stated` — the statements the module's code lines open `import` with, counted
at column zero off the same comment-stripped lines the reader matches over —
beside the `engine`/`other` partition of what the pattern reached. The
per-file verdict asserts `engine + other === stated`, so a spelling the one
regex does not reach sums short and names the file and both numbers.

Deliberately not widened: the pattern still reads one shape (double-quoted
specifier, a `from`, a closing semicolon). Probed both misses on the real
tree — `import { z } from 'zod';` in cascade reds `read 1 engine + 2 other,
against 4 stated`, and a side-effect `import "../src/index.ts";` in minimal
reds `read 1 engine + 0 other, against 2 stated`. The second is the arm that
mattered: a side-effect value import of the engine is exactly the runtime
resolution the describe exists to refuse, and the old reader never saw it.

Two things plan may want to read:

- The absence test was **retitled** to carry the pin phrase ahead of its own
  claim, rather than the account shipping as a second test. The account is
  what makes the absence verdict complete, so splitting it would have spelled
  the same arithmetic twice over the same real input (`engineering.md`, *A
  module is one job*). Old title `every example chain imports the engine
  type-only, with no runtime value import` was cited nowhere else.
- The verdict's `expect(valueImports).toEqual([])` was pre-existing residue
  under *chai truncates an inspected value* (`platform-facts.md`): a failure
  named no site. Folded into `expectNoFindings`
  (`tests/helpers/repoProgram.ts`), with the clause's whitespace collapsed so
  a multi-line value import stays one line rather than tripping
  `renderFindings`' line-break refusal.
