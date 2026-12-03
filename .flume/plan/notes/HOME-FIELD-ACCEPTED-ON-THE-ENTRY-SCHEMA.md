# Ship 1 of home landed; what ship 2 has to move

`home` is declared **after `per`** in `packageFields`, not after `acceptance`:
declaration order is the plan prompt's render order, and the hint says the
home is read off the cited ruling, so a plan tick reads the two together.
Build's prompt renders it beside the acceptance criterion as the section
asks — the bullet right after `entry.acceptance`. Ship 2 should leave that
placement alone; it is pinned by `tests/harnessPrompts.test.ts`'s adjacency
read, which reds if either bullet moves.

For ship 2 (require it), three things move together:

- The schema: drop `.optional()` on `home`. Nothing else in `harness/`
  reads the key — no constant was needed, so there is no second spelling to
  chase (the `interface` field's pattern, not the `rank`/`contractTouching`
  one).
- The standing queue: every entry needs a `home` written from its own
  ruling first, or the pending gate reverts ship 2 and the retry meets the
  same queue. That is derive's backfill, and a ruling naming no home is the
  question the hint describes rather than a home derive invents.
- `tests/harnessEntryExtension.test.ts` carries
  *an entry omitting home parses while the field is optional* — that case
  inverts at ship 2 (omission refused, naming `home`). Plan should name the
  inversion in ship 2's entry rather than leaving build to notice a pin it
  has to rewrite.

Two rosters outside the declaration name the package's fields and are
test-pinned closed: `docs/CHAIN-AUTHORING.md`'s harness-package bullet
(updated here) and `PACKAGE_FIELDS` in the schema test, which now derives
its insertions from a `BESIDE` map keyed by the field each follows. A field
added later needs both, and the docs read reds until the page names it.
