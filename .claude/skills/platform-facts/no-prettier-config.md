<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# This tree has no prettier config, and prettier reflows it at 80

The repository declares no prettier configuration and no prettier dependency;
the tree is hand-formatted at width 100. `npx prettier --write` therefore
reflows a whole file at prettier's default 80, and its other defaults do not
match what is on disk either, so the first write is a large unrelated diff.
Format by hand. Adopting a formatter is a posture decision with its own ask,
not a side effect of this footgun.

**Source:** The tree itself, for the missing config and the width; UNVERIFIED for prettier's defaults (no document, probe or version recorded).
