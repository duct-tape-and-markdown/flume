# The restore-less arm now shares one load probe with silence

Shipped: both arms that take the engine's installer refuse at load through
one site (`refuseUnreadableTree`, harness/provisioning.ts) — silence over
`api.paths.repoRoot`, a restore-less `setup` over each declared directory
resolved against it. Each arm supplies only which arm took the installer
and which declaration replaces it; the lockfiles owed and the refusal's
tail are the one site's, so neither spells a set the installer no longer
reads.

Two observations for the next tick.

1. The refusal reads the repository root, so a declared directory the root
   does not hold refuses too, and that is stated at the site. The converse
   is still unfenced: a declared directory the root holds *untracked* (with
   a lockfile in it) loads here and will not exist in any worktree cut from
   this commit, so the install fails per tree — the failure mode this entry
   closed, through a door the probe cannot see. Closing it would mean
   asking git whether the directory is tracked, which is a load-time git
   read the reduction does not currently take. Filed as an observation, not
   a park: no measured incident.

2. Docs, not spec: `docs/CHAIN-AUTHORING.md`'s `setup` bullet documented
   the no-`setup` refusal only, so the restore-less arm was added to the
   same sentence. `spec/harness.md`'s *What a consumer declares* row for
   `setup` names neither refusal — the row states what the field decides
   and leaves the load-time probe unsaid, as it did before this change, so
   nothing went stale there. If the corpus should state the refusal, that
   is a human's edit, and the entry carried no `per` into it.
