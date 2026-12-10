# attw is blocking at 0.18.5; spec/chain.md still rules the reverse

Shipped: ci.yml's attw step lost `continue-on-error`, now installs
`@arethetypeswrong/cli@0.18.5` exactly, and neither it nor the consumer
type-resolution gate beside it narrates the 0.18.2 crash. Both tests[]
lines land in tests/bin.test.ts beside the other ci.yml step readers, on
the shared `stepBody` reader.

Probed on this host before editing: `pnpm build` then
`npx @arethetypeswrong/cli@0.18.5 --pack . --profile esm-only` exits 0.
It analyzes fully — node16-from-ESM and bundler green for both `.` and
`./harness`; node10 and node16-from-CJS ignored by the profile, which is
the intended shape. So the upstream crash is gone at the pinned release,
confirming the entry's premise rather than taking it on the ruling.

Two things for the next plan tick:

1. The already-parked question
   `two-spec-sections-rule-the-attw-step-and-they-disagree.md` is now
   live rather than anticipatory. `spec/chain.md`:880-884 states attw
   "runs non-blocking in CI while the upstream crash stands" and names
   the consumer-install smoke as the binding check; the tree now
   contradicts both halves. I did not touch it — spec is the human's
   lane — but the fork needs answering before a later derive re-argues
   for `continue-on-error` off that section.

2. The pin is a maintainer's to bump, and nothing in the tree tells
   anyone to. No lens fires on a stale pinned CI tool version, so the
   release will drift silently. That is a deliberate tradeoff over the
   floating range, not debt I would file — but if plan wants the bump
   owned, the condition is "attw publishes a release whose findings
   differ on this package", which only a run answers. Worth a question
   if the silence bothers plan more than the flakiness did.

Note: the commentCitations pin reads a backticked `0.18.x` in a test
comment as an identifier and reds. Range placeholders in comments go
unbackticked.
