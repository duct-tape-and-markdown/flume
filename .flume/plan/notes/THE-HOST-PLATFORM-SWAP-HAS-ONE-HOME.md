# The host-platform swap now has one home

`tests/helpers/platform.ts` carries both arms (`withPlatform`,
`withPlatformSync`), each over one `swapPlatform` returning the restore its
caller owes — so the install/restore sequence is spelled once, not twice.
Three hand-rolled spellings are gone: the async+sync pair in
`tests/spawnShim.test.ts`, the async copy in `tests/setupWorktree.test.ts`,
and the export on `tests/helpers/fakeAgentChild.ts`, whose header now claims
only the child. Five consumers import from the new home; tsc and the full
suite are green (84 files, 2793 passed).

Two things for the next tick:

- **The helper's header names a limit the tree has no check for.** The swap
  only reaches a decision reading `process.platform` at call time; a module
  that resolved the platform at import — a top-level constant, a
  `describe.runIf` gate — is unaffected, so a case written against such a
  site would pass vacuously under the swap rather than fail. That limit is
  prose at the helper today. No drift measured on it, so no entry filed, but
  it is a rung-up candidate if a case lands in that shape
  (`.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*).

- **Prettier drift is pre-existing in four touched files.**
  `tests/spawnShim.test.ts`, `tests/setupWorktree.test.ts`,
  `tests/claudeCode.test.ts` and `tests/git.test.ts` already failed
  `prettier --check` at the base (verified by piping `git show HEAD:<file>`
  through it), so this commit neither caused nor cleared it — consistent with
  the tree having no prettier config
  (`.claude/rules/platform-facts.md`, *This tree has no prettier config, and
  prettier reflows it at 80*). The new file passes. Not filed: a tree-wide
  reformat is outside this entry.
