<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Tests

The ladder and a fix shipping its test are the rule's (`engineering.md`).
These are the practices beneath them.

- **Refusal beside its twin.** Every refusal case sits beside the input that
  must keep working, so a check that refuses everything fails. This is the
  refusal-side twin of the vacuity pin (`engineering.md`, *A green verdict is
  proven non-vacuous*).

  ```typescript
  // WRONG — passes for a parser that refuses everything
  expect(parseEntry({ tga: "X" }).ok).toBe(false);

  // RIGHT — the misspelling is refused and the right spelling keeps its data
  expect(parseEntry({ tga: "X" }).ok).toBe(false);
  expect(parseEntry({ tag: "X" })).toMatchObject({ ok: true });
  ```

- **Pin rules, not tunings.** A tuned value (a budget, a retry count, a
  threshold) is passed in or derived from its constant, never written as a
  literal in the assertion. Otherwise the test breaks the day someone
  retunes, while the rule still holds.

- **Assert through the interface.** An internal is asserted only when it is
  the contract, and the test's title says so. A behavior-preserving rewrite
  leaves the test green, or the test is mirroring the implementation.

- **A unit test touches no network, model, real clock, or live `claude`
  process.** A function that needs one is not the unit; inject the seam.
  A real git repo in a temp dir is fine: git is the substrate flume
  decides from, and a mocked git would re-author its behavior by hand
  (`engineering.md`, *A seam gate reads what the real writer wrote*).

- **Not a test's job:** a speed promise (measure it), model output (that is
  what judges are for), a library's own behavior, glue.

- **A red is always real.** Never retry it or argue with it.
