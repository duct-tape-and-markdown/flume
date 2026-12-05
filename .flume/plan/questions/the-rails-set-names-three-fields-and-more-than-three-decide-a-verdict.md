# The rails set names three fields, and more than three decide a later tick's verdict

Found by the posture sweep over `harness/declaration.ts`. Needs a ruling
because the fix moves a `spec/` sentence, which no autonomous phase writes.

## What is on disk

`spec/harness.md:533` (*What a consumer declares*, the `fence` row) states the
rule: "Build may change the environment the declaration states, never the
rails it is judged by: the package refuses a build commit that changes the
fence, the gates, or the agents a phase runs under."

`harness/declaration.ts:769` is that sentence as code — `RAILS = ["fence",
"gates", "agents"]` — and `movedRails` (`:818`) is what the rails gate
(`harness/gates.ts:1333`) refuses a build commit over. Build's fence names
`.flume/declaration.ts` (`.flume/declaration.ts`, the `fence.build` list), so
every other field of the declaration is build's to edit, by design.

Three of those other fields decide what a *later* tick is judged by:

- **`runner`** (`harness/declaration.ts:468`). `harness/chain.ts:150` calls it
  — `declaration.runner({ api, provision })` — and the judge drives exactly
  that value (`harness/judge.ts:412`, `harness/judgeGate.ts:172`). A factory
  returning a runner whose `run()` reports `ok: true` with no failures makes
  every subsequent tick's judge green over nothing.
- **`shell`** (`harness/declaration.ts:520`). `harness/chain.ts:253` passes it
  to `constructGate`, so it is the interpreter of every declared `shell`/
  `script` gate's command line, and `harness/provisioning.ts:198` spawns
  `setup.restore` under it. `runnableShell` (`harness/declaredShell.ts:62`)
  probes it with `<shell> -c "exit 0"` only, so a value that resolves and
  ignores its argument — `true` on posix — passes the probe and then exits 0
  for every declared command gate, and silently runs no restore.
- **`resolver`** (`harness/declaration.ts:473`). `harness/citeResolver.ts:105`
  reads it as the section resolution every `per` cite is checked through, so a
  resolver answering "found" for anything retires the `per cites resolve` gate
  for the plan slices.

None of the three is in `RAILS`, so the rails gate passes a commit that
rewrites any of them while reporting `<rel> states the fence, gates, agents
this tick ran under` (`harness/gates.ts:1385`). The tick that lands the edit is
still judged under the declaration it loaded at start; the next one is not.

Reachability is the ordinary path, not a contrived one: `.flume/declaration.ts`
is inside build's fence precisely so build can edit what the declaration
states, under the schema the run already holds (`spec/harness.md`, the `fence`
row).

Nothing says this has happened. The question is whether the fence the spec
sentence draws is the fence it meant to draw.

## The fork

**A — widen the rails.** Add `runner`, `shell` and `resolver` to the spec
sentence and to `RAILS`. The principle already stated resolves it: a field
whose value decides what a tick is judged by is a rail whatever else it also
is. `fence` is environment by the same reasoning — which paths exist is the
repository's fact — and is a rail because of what it decides.

Cost: a build tick can no longer repair a `shell` the host stopped resolving,
or a `runner` whose tool moved, without a human landing it. For `shell` that
cost is real but small — the declaration is committed, so it is a host-shaped
value a human already edits per host — and `runnableShell` refuses at load
rather than mid-run, so the failure is loud and immediate.

**B — keep them environment, bound the hazard at the probe.** Leave `RAILS`
and strengthen what the package proves about a declared value: have
`runnableShell` prove the shell *carries* its argument (probe `-c "exit 7"`
and require 7, not 0), and have the chain factory assert the runner factory's
return supplies the four operations. That closes the two shapes above without
taking the fields away from build.

Cost: it closes the shapes it anticipates and no others. A runner whose
`run()` is real and whose `runAtBase()` reports a clean base is still green.
It is a bound on the symptom, where A is a bound on the authority.

**C — derive the rails rather than list them.** `harness/declaration.ts:768`
declines this on purpose ("Three names rather than a predicate over the
schema: every other field is environment by default, so a field added to the
schema joins the editable side and this list is where a new rail is declared
one"). Worth re-reading only if the ruling is that defaulting to editable is
itself the wrong default — i.e. a field joins the *rails* until declared
environment.

## Recommendation

**A, plus B's stronger shell probe.** A is what the stated principle entails,
and it is the only one of the three that bounds the authority rather than the
symptom; the sharper probe is cheap and catches an honestly-misdeclared shell
on a host where no rail moved at all. C reads as the larger change for the
same outcome, and its default-inversion would make every future schema field
a human's to land.

Whichever way it goes, the ruling belongs in `spec/harness.md`'s `fence` row —
the sentence enumerates the three, and the list in `harness/declaration.ts` is
derived from it. A plan entry can then cite that row.
