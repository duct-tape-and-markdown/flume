# Does the chain surface stay five named typed points, or become one ordered event chain?

Raised from `inbox/2026-12-10-mods-route-every-act-through-one-seam.md`, a
design review of Claude Code's mod system (2.1.341, read from the binary's
bundled examples and messages — no published docs) against flume. The record
made two observations. The second is **answered from the corpus below** and
needs nothing from you; the first is this question.

## The question

A mod registers `on(event, ($, e, next) => …)`. Every act — the engine's own
included (`tool.call`, `prompt.compose`, `ui.render`) — is one typed event
passed down a single chain, built-ins innermost, and **order is authority**:
managed layers seat outermost and see each result last. Flume instead names
the points — `Phase.gates`, `Phase.handoff`, `Phase.writablePaths`,
`Chain.order`, `Chain.entryExtension` — each a typed field a declaration
fills.

Both shapes satisfy `engine-boundary.md`, *Surface, not prescription*: "a
typed place to declare a value" says nothing about whether the places are one
event stream or several fields, and nothing in `docs/INTENT.md` ranks them.
So the call is yours.

Two halves of the record's framing the corpus **does** settle, which makes
the question narrower than it arrived:

- **The harness needs no stack to sit beside a consumer's declaration.** It
  already composes by application: `harness/` is one chain, written by flume,
  applied to a declaration (`docs/LAYERS.md`, *Border 1 — engine to harness*;
  `spec/harness.md`, *What this repo is*). A consumer seating a layer
  *outside* the harness to intercept a harness-authored gate's result is
  re-authoring the discipline, which `docs/LAYERS.md`, *Border 2 — harness to
  consumer* reserves: "a consumer enables, disables, and declares; it does not
  re-author."
- **Extensible inward is the tie-breaker already on the page**: "a layer
  extends the one inside it only through that layer's declared points, and
  never by rebuilding what the inner layer already holds" (`docs/LAYERS.md`).
  An event chain keeps that only while each event is itself a declared point;
  it loses it the moment a layer's authority comes from *where it sits*
  rather than from what it declared.

### (a) Keep the named points

Cost: a new extension kind is a new field, and the field count tracks the
surface (five today). Gain: each field is a compile-time contract — `FlumeApi`
members are declared with `typeof` against the real implementation, "so the
handed surface cannot drift from what the engine exports: a signature change
breaks at compile time rather than at a consumer's tick" (`spec/chain.md`,
*The chain is a plugin, not a consumer*) — and a point's absence is a
typecheck failure rather than an event nothing hooked.

### (b) One typed event chain

Gain: one seam to learn; a new act is an event rather than a field, and
interception composes without the engine naming each case. Costs, two:
precedence becomes implicit, which is what *Told, not inferred* fences from
the other end — what a layer may change stops being stated at a named place;
and every point flume has today is a **value the engine reads once per tick**,
not an act it dispatches, so this is a re-modelling of the whole chain
surface rather than a widening of it. Pre-1.0 clean-slate posture
(`spec-plan-build.md`) makes that affordable, not free.

**Recommendation: (a), and delete this file.** The record's own third option —
"the mod API is early access and moves between releases" — is the same answer
from the outside: the one-seam shape's demonstrated value is in a host that
owns every act in-process, and flume's acts are a tick's commit and the disk
it leaves. (b) buys composability flume's own two borders already forbid
(`docs/LAYERS.md`, Border 2) and pays for it in implicit precedence. If you
want one thing from the mod model, it is the *naming* — a point per act
rather than per field — which (a) reaches by adding fields.

## Answered from the corpus, not parked — "deny before the act"

The record asks whether the fence should deny a write before it lands,
through a `tool.call` hook, rather than diffing a tick's commit and reverting.
Three cites settle it:

- **The fence holds for every `Agent`, and a mod holds for one provider.** The
  agent seam is opaque and provider shape lives in one adapter
  (`spec/chain.md`, *The agent seam*); `docs/INTENT.md`, *The spine* puts
  capability scoping among the things the harness owns precisely because it
  is what a prompt can drift on. Enforcement that exists only where the
  provider ships a mod API is not that guarantee.
- **Flume's answer to "a violation costs the whole tick" is a pre-check one
  layer earlier, decided on disk.** `spec/pending.md`, *`pendingGate` —
  validation and fence pre-check as an opt-in builtin* fails an entry whose
  declared paths cannot survive the consumer's fence "here, at the producer's
  own commit, naming the offending paths, instead of being handed downstream
  as work guaranteed to revert." That is deny-before-the-act in the shape
  `engine-boundary.md`, *Told, not inferred* requires: "anything that changes
  what is on disk is decided from what is on disk." A deny read off an
  in-process tool-call event is the durability that rule names.
- **The hazard runs the other way first.** #51 — ticks load every plugin the
  project enables — means a mod seated for operator sessions already runs
  inside every tick, so a tick cannot be sure a deny-mod is *not* loaded. Any
  tick-scoped mod waits on #51, and whether flume ships a deny-mod at all is
  #52's question, where it is scoped to operator sessions and inert in ticks.

So: no entry, and nothing for the fence to change. Pre-act denial is reachable
today by moving a check to the producer's gate, not by moving the fence into a
provider.

Checked: the whole record; `docs/INTENT.md`, *The spine* and its non-goals;
`docs/LAYERS.md`'s three layers and both borders; `spec/chain.md`, *The chain
is a plugin, not a consumer* and *The agent seam* in full; `spec/pending.md`,
*The entry-scoped write guard is opt-in, and off by default* and
*`pendingGate` — validation and fence pre-check as an opt-in builtin*;
`spec/harness.md`, *Where it lives* and *What this repo is*;
`engine-boundary.md`, *Surface, not prescription* and *Told, not inferred*;
GitHub #51 and #52 as read with `gh issue view`; and `git log` over every
`plan:` body, which carries no prior ruling on the seam shape.
