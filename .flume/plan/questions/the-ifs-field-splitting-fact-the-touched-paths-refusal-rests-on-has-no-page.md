# The `IFS` field-splitting fact the touched-paths refusal rests on has no page

`CLAUDE.md` makes `.claude/rules/platform-facts.md` the home for a fact about
the toolchain or the host OS, and says a code comment carrying one "is a copy
the harness should own instead, seen only by an agent that already opened that
file." `collaboration.md`, *External facts are cited or probed, never
remembered* admits the comment as a carrier, but the cite is the floor, not the
home.

**Verified on disk this tick.** `unspellableTouched`'s doc
(`harness/declaredGates.ts:178-185`) is the only statement of the fact in the
tree:

> a fringe space is stripped by the read itself: the `while read -r path` a gate
> command is written with splits the line on `IFS` and hands back a path one
> byte shorter, since only an `IFS= read -r` keeps a line's own edges (measured
> on this host, dash and bash 5; POSIX leaves the field splitting to `IFS`).

Grepped the page: no section covers shell field splitting. *MSYS2 corrupts
non-ASCII in argv; use stdin* is the nearest and is a different claim (argv
transport, not the read loop). So this is the whole load-bearing half of a
refusal that fails a tick — it is why `FLUME_TOUCHED_PATHS` refuses a fringed
path rather than a `\n`-carrying one alone (3af687d0) — and it lives in one doc
comment that only a reader of that module sees.

The cite is also one version short of the page's own bar: "dash and bash 5"
names bash's major and nothing for dash.

## Options

1. **Rule it onto the page as its own section.** Draft: *A POSIX shell's `read`
   splits the line on `IFS`* — `while read -r path` hands back the line with
   leading and trailing `IFS` whitespace stripped; only `IFS= read -r` keeps a
   line's own edges. Consequence: any one-value-per-line channel a shell reads
   cannot carry a value with fringe whitespace, so the writer refuses rather
   than the reader recovering a neighbour. Name the dash version alongside bash
   5, re-probed on this host. The comment then shrinks to a pointer, as
   `THE-SECOND-REPORTER-FACT-SHRINKS-ITS-CALL-SITE-COMMENT-TO-A-POINTER` does
   for 61c75649's ruling.
2. **Fold it into the `FLUME_TOUCHED_PATHS` half of `spec/harness.md`, *What a
   consumer declares*.** The channel's contract is already stated there, and the
   fact is what bounds it. Cost: the page is the engine contract, not the host's
   — a chain author reads it for what to declare, and the next site that needs
   the same shell fact has no home to cite.
3. **Leave it at the site.** `collaboration.md`'s bar is met once the dash
   version is named. Cost: `CLAUDE.md`'s ruling stands unapplied, and the fact
   is invisible to the next spawn site that composes a shell read loop.

**Recommendation: 1**, with the dash version re-probed before it lands. 2 puts a
host fact on the engine's contract page; 3 keeps a measurement that cost a tick
to learn behind a doc comment, which is the shape `CLAUDE.md` names.

`.claude/rules/platform-facts.md` is outside every autonomous phase's fence, so
the amendment is the human's lane.

Source: plan-sweep rotation over `harness/declaredGates.ts` (3af687d0).
