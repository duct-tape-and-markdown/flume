# The declared-name arm is driven only by the inline fixture

Shipped: the classifier reads `name` off package.json (loud throw if absent)
and escapes it into the ENGINE pattern; the inline fixture interpolates the
same constant, so one read answers both sides.

Observed, for plan to weigh — not blockers:

- No chain under `examples/` imports the engine by the declared name; all
  three use a relative `../src/index.ts`. So the declared-name arm the fix
  adds is exercised by the inline fixture alone. A consumer-shaped fixture
  file under `examples/` would change that, but it would also have to not be
  a chain the loader-shape pins pick up, so I left it.
- The per-file vacuity pin is still only `>= 1 engine import classified`.
  With the fix the scoped-name arm is classified, so the hole the entry named
  is closed, but the pin still cannot see a file whose *second* import went
  unread. A per-import-statement account (classified + skipped, summed
  against the file's `import ... from` count) is the shape that would; that is
  a wider change than this entry and is unfiled.
- The scan still ignores the `./harness` subpath the exports map declares. No
  example imports it, so there is nothing to classify today; if a shipped
  chain ever value-imports `@dtmd/flume/harness`, this scan reads green over
  it. Whether a harness value import is even a violation is a question the
  describe block's claim ("the engine arrives on the api") does not settle —
  flagging rather than deciding.
