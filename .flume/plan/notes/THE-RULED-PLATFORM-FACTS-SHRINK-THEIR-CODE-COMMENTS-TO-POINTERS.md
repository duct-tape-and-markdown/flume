# The CJS half had two leaning cites the entry did not name

The entry named two cites on `loadChainModule`'s doc (`harness/gates.ts`,
`tests/harnessGates.test.ts`), both on the ESM-answers-disk-now half, which
stayed. Dropping the CJS half stranded two more, so the shrink re-homed them
to the page in the same commit (`engineering.md`, *Narration is the ladder's
bottom rung*, the re-homing bullet):

- `tests/loop-process-boundary.integration.test.ts:245` cited
  `loadChainModule` by name for "a second load inside one process does not
  answer a rewrite" — exactly the half the page now owns. Repointed.
- `tests/cli.test.ts:4765` stated "on this tree a second load ...
  re-evaluates nothing" with no source at all. Its cite to `loadChainModule`
  is for factory re-application, which the doc keeps, so it was not stranded;
  the uncited platform claim beside it got the page cite.

Both fixtures sit under `tmpdir()` with no manifest above them, so the CJS
reading is the right one for each; both comments now say which context they
are in rather than stating the fact flat. Worth plan knowing: the
manifest-conditional fact is now stated per fixture at three test sites, and
a fourth fixture that plants `"type": "module"` (`tests/cli.test.ts:2445`)
reads the other way. If that family grows, the condition wants a helper that
writes the manifest and says which reading it buys, rather than a sentence
per site.

The third ruled fact (`node -e <code> parses later --opts as node's own`) has
no code comment on the tree — grepped for its phrases and for the remedy
across `src/`, `harness/`, `tests/`. Nothing owed, so this entry closed with
two facts' comments plus the two re-homings.
