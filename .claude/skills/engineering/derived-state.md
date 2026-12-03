<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Derived state is computed, never restated beside its source

A value computable from existing state enters the tree as a computation, never a second stored copy kept in sync by discipline.

These files are re-injected verbatim into every tick, so a restated
fact is both a per-tick token tax and a second thing that can go stale
against the source it paraphrases.

**Tell:** two fields updated together; a tick-written file listing what another on-disk artifact already holds; a sync step.

**Held by:** the sweep's read.

Two copies of one
truth is a bug class no compiler checks, and the copy always wins the
argument it should lose — it reads as authoritative while being stale.

- In code: a field derivable from other fields is a getter, not storage.
  Caching a derivation is the sanctioned exception, taken for a measured
  cost, with one home and one invalidation.

- **In artifacts, the same bar.** A tick-written file restating what
  another on-disk artifact already holds — a queue listing beside
  the ledger, a question listing beside `questions/`, a HEAD sha
  beside git — is the same defect wearing prose. The artifact that owns the
  fact is the only one that states it; everything else points.

- The test is ownership, not convenience: if regenerating the copy from its
  source would be mechanical, the copy should not exist.
