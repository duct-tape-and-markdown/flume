# Two spec sections rule the attw step, and they disagree

`spec/cli.md`, *Distribution* now rules attw a **blocking** CI step on an
exact installed release, and names the compiled **consumer type-resolution
gate** as the binding declaration-shape check.

`spec/chain.md`:880-884, *The package a chain loads through*, still rules the
opposite: attw "runs non-blocking in CI while the upstream crash stands; the
binding declaration-shape check is the consumer-install smoke". Both halves
are stale — the upstream crash is gone at the probed 0.18.5 (ruling 1d14330),
and the install smoke and the type-resolution gate are two separate steps that
`spec/cli.md` distinguishes.

Verified on disk this tick. The spec locus retired the `spec/cli.md` wording
in the window a8c074b6c; the `spec/chain.md` sentence was not swept with it.

**Why it matters — and it is now live, not anticipatory.**
`THE-ATTW-STEP-IS-NON-BLOCKING-OVER-A-FLOATING-RELEASE-SO-A-WORKING-EXPORTS-CHECK-IS-DISCARDED`
shipped at `12f08f8e6`: the step lost `continue-on-error` and installs
`@arethetypeswrong/cli@0.18.5` exactly, probed green on this host before the
edit. So `spec/chain.md` now states the reverse of what `.github/workflows/`
holds, and a later tick deriving against that section re-argues for
`continue-on-error` off a sentence the tree has already contradicted.

**The fork.** Which section owns the ruling?

- **Point, don't restate** (recommended): drop the attw clause from
  `spec/chain.md` and cite `spec/cli.md`, *Distribution* — the shape that
  section already takes for the README's prerequisite line
  (`spec/chain.md`:879), and what `spec-writing.md`, *The spec does not
  restate a sibling* asks for.
- **Keep both**: reword `spec/chain.md`'s clause to match. Leaves two homes
  for one CI fact, which is how this drift happened.

`spec/` is the human's lane — plan cannot edit it.
