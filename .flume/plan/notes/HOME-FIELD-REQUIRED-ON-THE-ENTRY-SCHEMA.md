# Requiring a field invalidates in-repo fixtures, not just the standing queue

Shipped: `home` is `z.string().min(1)` and the optional arm inverted. The
queue precondition the park named was met — all three standing entries carry
a `home`, so the pending gate parses.

**The part worth plan's attention.** The two-ship rule (`spec/harness.md`,
*The entry extension*) reasons about the standing *queue* only, and the entry
predicted two files on that basis. Requiring the field also reds every
in-repo fixture that composes an entry through the real validator, which is
the agreement-gate shape this repo prefers everywhere
(`.claude/rules/engineering.md`, *A seam gate reads what the real writer
wrote*). Five fixture helpers needed the field, in four more files:
`tests/harnessWindows.test.ts` (`queued`), `tests/harnessOrder.test.ts`
(`entry`), `tests/harnessGates.test.ts` (`entry`),
`tests/harnessPrompts.test.ts` (two inline, one of them `chainOfParents`).
All inside build's writable paths, so this was work rather than a blocker —
but a future `files` prediction for a require-the-field entry should name
them, and the rule's own prose covers only half the blast radius.

**One shape added.** `entryQueueWithout(field)` in
`tests/harnessEntryExtension.test.ts`: the base fixture now carries `home`
(every case about some *other* field needs an input that parses), so the
refusal case needs an explicit omission rather than a spread. It throws when
the base never carried the key, so a rename cannot leave the refusal case
asserting over an already-whole input.

Build's prompt paragraph for `home` (`harness/prompts/build.md`) was already
unconditional; it is now guaranteed to describe a present field, and no
conditional read of the field existed anywhere to retire.
