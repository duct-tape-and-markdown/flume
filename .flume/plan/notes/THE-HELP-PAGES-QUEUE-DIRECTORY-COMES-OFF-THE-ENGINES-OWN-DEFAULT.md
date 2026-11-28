# The queue directory is composed; the bare-root spellings are what escaped

Shipped: `PENDING_DIR` (`src/cliHelp.ts`) is `gitPath(DEFAULT_PENDING_REL)`,
and the six pages' literals render off it. Rendered output is byte-identical
on this host (diffed both trees), so no other help assertion moved.

Two things for the next derive.

**The sibling scan's blind spot is the root prefix, not the module.**
THE-CLI-SURFACES-...-OWN-RECORD's literal scan keys on
`${STATE_ROOT_DIRNAME}/...`, so every one of these six spellings — `plan/pending/`
stated bare, without `.flume/` — sat inside its subject modules and outside its
pattern. The new pin is a second reader over the same two sources for that
reason, which is why `helpModuleSources` now holds the module list once. Any
other engine-owned name a page states *without* the root is in the same gap and
nothing reads it. Worth a lens or a widened pattern rather than one entry per
constant; not widened here, since a widened pattern wants its own measured
drift.

**The pages state the queue without the state root, and `docs/CLI.md` states it
with one.** `docs/CLI.md:201` says `` `.flume/plan/pending/` ``; `flume check
--help` says `plan/pending/`. Both now derive, so neither drifts against the
engine, but they disagree with each other about whether the root is part of the
name a reader greps for. Not a defect I could decide inside this entry — it is
copy, and the copy says "the working tree's", which reads fine bare. Flagging
it as the kind of thing one surface should own.

**The carve-out that excused the literal was wrong on its own terms.** Its
reason — `DEFAULT_PENDING_REL` is `join`ed, so win32 spells it with a
backslash — was true, and `gitPath` (the engine's own exported fold, used for
exactly this at `tests/harnessLayout.test.ts:192`) answered it the whole time.
A doc that names a real platform problem reads as a closed question even where
the shipped fix is one import away.
