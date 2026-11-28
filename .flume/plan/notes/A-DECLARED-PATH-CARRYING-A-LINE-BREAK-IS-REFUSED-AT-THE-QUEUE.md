# The declared-path atom now refuses a line break; two neighbours still admit one

Shipped: one `DeclaredPath` atom (`src/PendingSchema.ts`) behind
`files.new[].path`, `files.edit[].path` and `files.retire[]`, refusing `\n`
or `\r` at the read of the entry's own file. Both parses go through
`PendingEntryCore`, so the strict read and the chain-less one refuse
identically with no second spelling.

The rendered prompt hint for `files` now states the refusal too: the parse
takes it, so a producer judged by it has to have been shown it
(`engineering.md`, *A seam gate reads what the real writer wrote*). One test
drives the hint and the real parse together.

Two neighbours a later entry may want, both out of this one's scope:

1. `phase.writablePaths` — chain-declared, no schema holds it, and it feeds
   the *same* two renders (`unscopedFenceLines`, `effectiveFenceLines`,
   `src/Prompt.ts`). A ceiling glob carrying a line break renders a second
   line nothing enforces exactly as a declared path did. The entry named it
   out of scope; nothing closed it. If it should close, the refusal has no
   obvious home — `Chain`/`Phase` validation is not a schema parse today, so
   this is a shape question before it is a patch.
2. `observedFiles` — left admitting a line break on purpose, and the atom's
   doc says why: those paths arrive as git reported them, a path on disk may
   legitimately carry a newline, and `oneLinePath` (`src/paths.ts`) is the
   engine stating an observation one line per path rather than refusing one
   it did not author. Not debt; a declared asymmetry, cited at the atom.

Unrelated to the fence shape: `harness/`'s two `path: z.string().min(1)`
atoms (`PerSchema` in `entryExtension.ts`, the `script` gate in
`declaration.ts`) are different subjects — a page cite and a spawn target,
neither rendered one-per-line — so this entry left them alone.
