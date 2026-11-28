# resolveVitest reads the entry point off the manifest it already resolved

Shipped as written: `entryNamedBy` (`harness/vitestRunner.ts`) reads the
resolved manifest and returns what its `bin` names; `resolveVitest` joins that
to the manifest's directory, and a manifest naming no entry point refuses
instead of composing one. Both named cases red on the pre-fix file (the
composed-literal case for the planted second filename, the refusal case for
the manifest with no `bin` beside a present `vitest.mjs`), green after; full
default lane green, 80 files.

One widening past the entry's wording, flagged rather than taken silently:
the entry named `bin.vitest`, and the read takes **both** spellings npm's
`bin` field has — a bare string (the entry point of a package whose command
is its own name) and the command map, where `vitest`'s own key is the one a
run of vitest reaches. Reading only the map would make a vitest release that
spells `bin` as a string refuse a working install, which is the same
embedded-layout fact the entry removed, one field deeper. Stated at the site;
no test covers the string arm, since no release this tree can resolve
produces it and a planted one would pin the fixture's own vocabulary rather
than the tool's.

Nothing else observed. The `bin` read is now the second load-bearing reason
the resolution goes through the manifest — the first being that it is the one
door to the install root embedding no layout depth, stated only in
`resolveVitest`'s own doc comment and nowhere in `spec/`. A later change that
reaches the install root another way loses both at once.

The prior tick on this entry was reverted at `afterMerge` over a base-red the
gate disowned — the batched-merge finish-order flake in
`tests/Dispatcher.test.ts`. `cf941927` fixed that upstream and is an ancestor
of this tick's base, so the span re-ships unchanged; nothing in it was
implicated.
