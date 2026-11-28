# A third restatement of the git wall sat in the same file, uncited

Both docs the entry named are shrunk to page pointers, keeping their local
decisions (48 with room to spare under a `wtBase` prefix; why the 255 ceiling
sits in the schema). Probed that the cites are live rather than merely
unflagged: a one-character respelling of either section reds
`tests/commentCitations.test.ts`, "every section a src/, harness/ or tests/
comment cites is a section its page still carries". Suite and tsc green; no behavior moved.

Not named by the entry, shipped here: `createWorktree`'s own inline comment
(`src/worktrees.ts`, at `dirName`) stated the ~200-char wall flat with no
source — the same defect, three lines from the fix, so leaving it while
citing the bar was not an option. It now points at `WORKTREE_DIRNAME_MAX`,
which carries the page cite. The remaining mentions in that file and in
`src/paths.ts` name the ceilings without restating the measurement, so they
were left alone.

Debt, for plan: the same git fact is restated uncited at two test sites —
`tests/Dispatcher.test.ts:24636` and `:25163`, both explaining a fixture's
depth — while `:25234` in the same file already carries the page pair. The
measured number is arguably that fixture's own rationale, so I left them out
of this src/-scoped diff, but by `collaboration.md`, *External
facts are cited or probed, never remembered* ("whichever actor writes it")
they are the same shape. One entry would close all three with the pair those
sites already have an example of.

Also confirmed by reading the page whole: both owning sections
(*`git worktree add` refuses long paths on win32, below MAX_PATH*,
*Filesystem `NAME_MAX` is 255, and scaffolding eats into it*) still name no
source — no git version, no host, no date, unlike their newer neighbours
there. The shrink moved each claim to the page that owns
it; it did not give the claim a source. That half stays the human's, as the
entry parked it.
