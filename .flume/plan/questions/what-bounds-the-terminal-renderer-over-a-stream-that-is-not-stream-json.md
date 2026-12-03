# What bounds `withTerminalRenderer` over a stream that is not stream-json?

`src/terminalRender.ts:45`-`:49` states the decorator's contract and its own
breach in one breath:

> The wrapped agent MUST produce stream-json NDJSON — for `claudeCode`
> (`src/claudeCode.ts`), that means `outputFormat: "stream-json"`. Without it,
> every line falls through the JSON.parse catch and is emitted verbatim with
> the tag prefix, which is silently wrong rather than an error.

`.claude/rules/engineering.md`, *Loud or nothing* allows a degraded path that
proceeds — "declared and cited at the site, with the refusal that bounds it
named". Half of that is here: the degradation is declared. No refusal is
named, and the sentence says in its own words that none exists. Every sibling
degraded path in the package names its bound —
`loadChainForObservation` ("`flume tick` and `flume check` refuse on this
same load", `src/cliChainLoad.ts:28`-`:35`), `trimRenderedPrompts` (`flume
status` exits `EX_IOERR` on the same directory, `src/renderedPrompts.ts`),
`onDiskIdentity` ("the answer is never handed back to an fs call",
`src/pathIdentity.ts`) — so this one is the outlier rather than the pattern.

**Checked first.**

- The fact that would bound it is already held one module over:
  `extractFinalMessage` (`src/claudeCode.ts`) carries `sawStreamJson` across
  the whole transcript and branches on it. The engine can already tell a
  stream that was never stream-json; this decorator never asks.
- Nothing downstream refuses. The renderer forwards the unparsed lines behind
  its tag, returns the inner agent's result unchanged, and leaves `usage`
  undefined — the `result` event is what carries it — so the tick's usage row
  lands with no figures and reads as an agent that reported nothing.
- The package's own chain cannot reach it: `harness/agent.ts` declares
  `outputFormat: "stream-json"` always. The reachable consumer is a chain
  composing the decorators by hand, which is who a public decorator is for.
- The pass-through is deliberate **and pinned**:
  `tests/terminalRender.test.ts:220` drives an invocation whose entire stdout
  is one non-JSON line and asserts both the tagged line and a clean return. A
  whole-invocation refusal reds that case as written.
- `git log -S` on both the sentence and the pin: both moved verbatim out of
  `src/Agent.ts` in `d36fd2970`, a behavior-free split. Neither is a ruling
  on the bound — nothing has ever decided it.

## The options

1. **Refuse at settle.** Count events across the invocation; an agent that
   settled having written output and no stream-json event throws, naming the
   likely `outputFormat`. Cost: the pinned case above becomes a mixed-stream
   case (a stray line beside real events — what the pass-through is for), and
   a misconfigured consumer loses the tick's work to a presentation concern
   *after* the agent has already run.
2. **Report at settle, refuse nothing.** Same detection, one operator line
   instead of a throw: "no stream-json event in this invocation's stdout —
   `outputFormat` is probably not stream-json". Keeps every pin (the line
   goes to the operator, never to `inv.onStdout`), and the prose then names
   that report as the bound. Cost: a decorator has **no narration seam** —
   `Logger` (`src/log.ts`) reaches the dispatcher's surfaces and an `Agent`
   takes none — so this needs either a `Logger` on
   `TerminalRendererOpts` or a decorator reaching `operatorLog`
   (`src/cliLog.ts`), which is the CLI's.
3. **Leave it, and narrow the prose.** Say what is true rather than naming a
   refusal: the renderer is lossy by contract over a non-stream-json agent,
   the loss is the condensation and the `result` usage, and the chain author's
   declaration is the only thing that can be wrong. Cost: the contract stays
   on prose, which *Narration is the ladder's bottom rung* prices as one
   forgetful tick from no defence.

## Recommendation: 2, with the seam question answered first

The agent has already run by the time anything can know, so a throw spends a
whole tick's work on a cosmetic misconfiguration — option 1 buys loudness at
a price *Loud or nothing* never asks for. Option 2 is loud at the point of
detection and costs nothing, and it is the only one of the three that leaves
`src/terminalRender.ts` able to name its own bound.

What needs a human: **where a decorator narrates.** A `Logger` field on
`TerminalRendererOpts` is a surface the chain declares (and every other
decorator would want the same one); `operatorLog` from a decorator is the
engine's CLI leaking into the agent seam. That choice is the whole of what
this question is waiting on — the detection and the prose follow either way.
