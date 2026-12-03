<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# A fix ships the test that would have caught it

Every defect fix includes a test that **fails on the pre-fix tree** — a platform fix with the input that reproduced it, a seam fix with its agreement case, a false green with its real assertion.

**Tell:** a `tests[]` line already green at the base (`green-on-base`).

**Held by:** the build judge: every `tests[]` line green on the merged tree and red at the base.

The entry's `tests[]`
names it and the commit body says what it pins.

- A fix derived from a downstream report does not ship until the report's
  **repro is reduced to a case this suite runs**. A fix aimed at a described
  symptom instead of a reproduced one is a guess.

- A fix whose regression genuinely cannot be pinned decidably says so out
  loud in the commit body — the named exception, never the default.

- A defect only one host exhibits ships its case gated to that host; the
  lane that runs there is the proof, the case need not red on the build
  host's base, and the commit body names the lane.
