# The stop write fires before trunk takes the span

`spec/harness.md`, *The default `handoff`* (:443) says build's ship
consult "writes it as each span ships", and `spec/loop.md`, *One tick is one
fresh process* makes the trigger a ship: "after a contract-touching ship, stop
the loop". The consult runs one step **before** the span reaches trunk, and the
one write it makes is the only thing in that step that a refused fast-forward
does not take back with it. So a marked span whose fast-forward is then refused
leaves `.flume/stop` on disk with nothing landed, the entry still queued, and
the next `flume loop` refusing until an operator clears the flag.

**Verified on disk this tick.**

- `src/mergeSpan.ts:791`-`:812` is the order, for every merge path: `const
  landing = await carry.land(...)`, then `fastForwardTrunk`, then — on a
  refusal — `{ fate: "tip-moved" }` or `{ fate: "uncommitted-work" }` with the
  comment at `:802` saying "`landing` is dropped with the candidate it was
  written into either way: the leg never sees it, so nothing it describes is
  reported as shipped". The batched leg repeats it at `:1049`-`:1070`.
- `src/waveMerge.ts:1097` and `:1258` are what `carry.land` runs: the
  `shipped` consult per span, and `:1399`-`:1400` states the invariant the
  ordering buys — "Trunk fast-forwarded to the candidate, so everything the
  landing step wrote into it is on trunk now — and only now does it reach the
  stage."
- `harness/chain.ts:442` hands the stop write `api.paths.flumeDir` — the
  absolute state root of the primary checkout, not the candidate tree the
  consult is handed as `repoRoot`. `.flume/stop` is gitignored
  (`.flume/.gitignore:9`), so the write is durable, outside the candidate, and
  does not itself become the uncommitted work that would refuse the move.
- `harness/contractStop.ts:84` is the write; `:36` is the claim it breaks —
  "the mark alone is not the deadline, landing the marked entry is."
- Nothing removes the flag on a refused fast-forward: the only writers are
  this one and `flume stop` (`src/cliStopFlag.ts:55`), and the readers are the
  supervisor's per-iteration check (`src/loopSupervisor.ts:1260`), the wave's
  refill read (`src/waveTick.ts:643`) and `flume wake` (`src/cliBaton.ts:219`).

The throw case is *not* this: a write that fails is caught by the consult, the
span still fast-forwards, and the spec's "its commit stays on trunk, the entry
stays queued" holds (pinned, `tests/harnessChain.test.ts`,
`tests/Dispatcher.test.ts`). The gap is the write succeeding and the move then
being declined.

**The section:** `.claude/rules/engineering.md`, *Loud or nothing* — a path
proceeding over an unresolved input, where the unresolved input is whether
trunk takes the candidate. `.claude/rules/engine-boundary.md`, *Told, not
inferred* states the sharper form of the same bar: "Anything that changes what
is on disk is decided from what is on disk."

**The fork.** The deadline has to sit before the next refill reads the queue
and after the span is really on trunk, and no surface the package has today
sits in that window: `shipped` is the only per-span consult the engine makes
(and it fires pre-landing), `afterMerge` gates fire earlier still, and the
`handoff` fires at the wave's end, which is the deadline 96d6c21e moved off
on purpose.

1. **Accept it and declare the bound at the site** — *recommended*. Over-stop
   is the safe direction: nothing landed, so nothing is running against a
   changed contract, and the cost is one flag an operator removes before
   relaunching. It needs the site's declaration (*Loud or nothing* asks for
   the refusal that bounds a degraded-but-proceeding path to be named) and one
   sentence of yours in `spec/harness.md` — the section today reads as though
   the commit is on trunk when the consult runs, which is also what 96d6c21e's
   body assumed ("an entry whose work landed").
2. **Move the deadline to a landed span**, which means new engine surface: a
   per-span post-fast-forward consult, or the landed set reported somewhere a
   chain can write from. An unrelated implementation would plausibly want
   "this span is really on trunk" too, so it is not obviously convention — but
   `spec/loop.md` says this rule is "operational, deliberately un-engineered
   while the event stays rare" and names the condition that would justify the
   engine owning it: "a second livelock despite the documented rule". Adding
   engine surface here is the bias `engine-boundary.md`, *Routing rule* exists
   to fence.
3. **Clear the flag when the move is refused** — rejected before offering: the
   package cannot observe the refusal either, so this is option 2 with a
   second hook.

My read is 1: the divergence is real but fail-safe, option 2 buys correctness
in a case that already means a foreign writer moved trunk or the checkout had
uncommitted work, and the spec itself ranks the arms. If you take 1, the
site's declaration is build's and the spec sentence is yours; if you take 2,
the engine half is an entry and the floor's move is a contract-touching one.
