# The push reached both pages as prose; nothing mechanical holds it

Shipped: README's trunk contract gains a paragraph (trunk is the local
branch, never pushed; remote/credential/refused-push are operator policy;
the `flume exclusive -- sh -c "git pull --ff-only && git push"` recipe under
the ship lock, citing spec/loop.md's lock section), and docs/CLI.md's
`exclusive` section carries publishing as a use of the verb beside the
merged remote change, the hand fix and the rebase, with the same recipe and
a sample block showing it.

Observed, for plan:

1. The entry's premise held on the engine side — `"git"` is spelled only in
   src/git.ts and no call site reaches push — but nothing pins *that*. The
   claim both pages now make ("the engine never pushes it") is prose over an
   absence, and the only instrument that would hold it is a scan asserting no
   src/ or harness/ git invocation names `push`. A single `git("push", ...)`
   call added anywhere would leave both pages silently wrong and every lane
   green. Cheap to pin (the git invocation surface is one module); I did not,
   because the entry carried no tests[]/pins[] and inventing one is plan's
   call, not mine.

2. docs/CHAIN-AUTHORING.md was left alone, as the entry's note directed. A
   handoff pushing `gatedTip` stays the consumer's policy, and the page says
   nothing contradicting the two edits.

3. Duplication watch: README now restates the ship-lock's "a merge waits its
   turn" fact that docs/CLI.md's `exclusive` section owns. I kept README's
   copy to one sentence and pointed at the verb's page for the mechanics
   rather than repeating the lock's taking/reclaiming/announcing prose. If a
   sweep reads the overlap as restatement, README is the side to shrink — the
   CLI page is the surface a consumer reads for the verb.
