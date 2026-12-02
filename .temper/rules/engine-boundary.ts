import { rule } from "@dtmd/temper/claude-code";
import { direct, doc, orient, sectionOf } from "@dtmd/temper/patterns";

const serves = "root/requirement/engine-scope";
// Each node restates the requirement its member satisfies: temper derives no
// default serves from the host (temper#87).
const say = (key: string, says: string) => direct(key, says, { serves });
const note = (key: string, says: string) => orient(key, says, { serves });

export const rule_engine_boundary = rule({
  name: "engine-boundary",
  satisfies: ["engine-scope"],
  prose: doc(
    sectionOf(
      "Engine/Implementation Boundary",
      say("1", `**The engine ships mechanism, never convention.** \`src/\` is a generic
harness; a \`.flume/\` chain (this repo's or any downstream repo's) is an
implementation. Every engine change must pass the
**second-implementation test**: would an unrelated implementation —
different workflow, different stack, different conventions — want
exactly this behavior, or would it want to choose? If it would choose,
the behavior belongs on the chain surface (config, declared schema,
policy knobs), not in the engine.`),
      say("2", `\`harness/\` is where that choice lives when flume itself makes it: the
harness package (\`spec/harness.md\`), flume's opinion shipped beside the
engine and opted into by a consumer's declaration. It imports \`src/\`; \`src/\`
never imports it. The second-implementation test governs \`src/\` alone — a
behavior \`harness/\` wants that would not pass it belongs in \`harness/\`, never
promoted into \`src/\` because the harness happened to need it.`),
      sectionOf(
        "Capability vs convention",
        note("3", `- A **capability** is machinery with an injection point: the chain
  supplies the value, the engine supplies the enforcement. Fences,
  gates, channel paths, capability-gated pickability, extension
  schemas. Capabilities enable use-cases — they belong in the engine.`),
        say("4", `- A **convention** is one implementation's choice hardcoded as
  everyone's behavior: a tag grammar beyond mechanical safety, a prose
  cap on a field the engine never reads, a named environment as an enum
  variant, a workflow field in the core entry shape. Conventions do not
  ship in the engine — they live in a chain's declared extension.`),
        say("5", `- The line between them: the engine validates and interprets **only
  what its mechanics consume**. Enforcing shape on payload it never
  reads is convention-policing.`),
      ),
      sectionOf(
        "Told, not inferred",
        say("6", `The engine consumes values it was **given**. It never derives a meaning it
was not given — and a capability whose injection point exists is not a
licence to guess when the chain declined to use it.`),
        note("7", `Two shapes, one defect:
- **Pattern-matching prose the engine did not author.** A regex over an
  agent's message, a tool's stderr, a commit body. The engine is
  reconstructing a statement instead of reading one.`),
        say("8", `- **Inferring intent from side effects.** Deciding what a tick *meant* from
  which paths its commit touched, which files it declared, or which globs a
  phase happens to own. The evidence is real; the conclusion drawn from it
  is invented.`),
        say("9", `**The test:** could the counterparty have said this outright? If yes, the
engine reads that statement or asks the chain to interpret — it does not
rebuild the answer from evidence. If no — an external tool emitting only
English, with no exit code or error code to key on — the divergence is
**declared and cited at the site**, the sanctioned exception rather than the
default.`),
        say("10", `**Evidence must be durable.** A decision made from a process's stdout is
state the engine is holding, not state on the disk the next tick reads.
Anything that changes what is on disk is decided from what is on disk.`),
        note("11", `**Why:** an inference is an opinion with no owner. It reads as mechanism, so
nothing re-litigates it, and it silently changes meaning the moment the
counterparty rephrases — a localized error string, a reworded prompt, a
convention the engine never agreed to.`),
      ),
      sectionOf(
        "Surface, not prescription",
        say("12", `The engine offers a typed place to declare a value. It does not choose
the value, and it does not tell the chain to carry the mechanism itself.`),
        say("13", `- **A default is mechanism** only when the engine consumes the value and
  a tick cannot run without one. Everything else is optional with no
  default; the example chain shows our value.`),
        say("14", `- **A hook receives facts, never re-derives them.** If a chain reads env,
  scans an engine-owned directory, or re-computes a verdict the engine
  already holds, the engine is missing a field. Add the field.`),
        say("15", `- **Verbatim copying is the detector.** A block that appears unchanged in
  every consumer's chain is a missing surface, not a chain concern. A
  spec ruling that says "the chain author does this" is the same defect
  in prose.`),
        say("16", `- **Opinion ships by name, opted into.** Recommended values live in
  \`examples/\` and \`docs/\`, never as an engine default a consumer must
  discover to turn off.`),
        note("17", `**Why:** a default that encodes taste is an opinion with the engine's
authority behind it; every consumer inherits it silently and the engine
becomes one implementation's tool.`),
      ),
      sectionOf(
        "Routing rule (plan, build, and interactive sessions)",
        say("18", `- When triaging a finding, first ask: **is this the engine's
  business?** If a chain could have decided it, route it to chain
  config/docs or park it as a boundary question — do not file an
  engine entry.`),
        say("19", `- Incident-driven derivation biases toward engine patches, because
  \`src/\` is the only surface the phases can ship to. Treat that bias as
  the failure mode this rule exists to fence.`),
        say("20", `- Policy constants (retry counts, quarantine scope, abort thresholds)
  enter the engine only as chain-overridable defaults, never as fixed
  behavior.`),
        say("21", `- The engine reports **facts** about a tick (commit landed or not,
  which gate failed, which paths violated the fence); chains own the
  **interpretation** (wake conditions, retry policy, what an outcome
  means).`),
        note("22", `**Why:** flume develops flume. Without this fence, the loop steadily
freezes its own conventions into the engine, and the generic harness
becomes a bespoke tool for its own development.`),
      ),
    ),
  ),
});
