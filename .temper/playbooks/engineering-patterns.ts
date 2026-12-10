import { direct, doc, factOf, orient, playbook, sectionOf } from "@dtmd/temper/patterns";

/**
 * The hands-on practices beneath the engineering standards: how a test, a comment, a schema,
 * a state-file write, a cap or a new gate is actually written. A playbook of its own rather
 * than prose topics on the `engineering` playbook, because that playbook's rule is a declared
 * posture page of the sweep: a pointer sentence added there would arm a whole-domain
 * rotation, and the sweep would file entries against practices that are not standards. Each
 * topic points at the standard it sits beneath and restates none of it.
 */
export const playbook_engineering_patterns = playbook({
  name: "engineering-patterns",
  description:
    "Hands-on code patterns beneath the engineering rule's standards. Use before writing or reviewing a vitest test, writing or trimming code comments, declaring a Zod field optional or nullable, writing back a JSON file on disk, capping a list or reporting the first N of something, or enabling a new gate or guard.",
  satisfies: { rule: ["code-practice"], skill: ["code-practice"] },
  trigger: { paths: ["src/**", "harness/**", "tests/**", "bin/**", "scripts/**", "examples/**", ".flume/chain.ts"] },
  facts: doc(
    sectionOf(
      "Engineering patterns",
      orient("about", `The practices beneath the standards in \`engineering.md\`, which stay the
rule. Each topic adds only what that page does not say.`),
    ),
  ),
  topics: [
    {
      name: "tests",
      when: "writing or reviewing a vitest test",
      prose: doc(
        sectionOf(
          "Tests",
          orient("tests-about", `The ladder and a fix shipping its test are the rule's (\`engineering.md\`).
These are the practices beneath them.`),
          direct("tests-twin", `- **Refusal beside its twin.** Every refusal case sits beside the input that
  must keep working, so a check that refuses everything fails. This is the
  refusal-side twin of the vacuity pin (\`engineering.md\`, *A green verdict is
  proven non-vacuous*).

  \`\`\`typescript
  // WRONG — passes for a parser that refuses everything
  expect(parseEntry({ tga: "X" }).ok).toBe(false);

  // RIGHT — the misspelling is refused and the right spelling keeps its data
  expect(parseEntry({ tga: "X" }).ok).toBe(false);
  expect(parseEntry({ tag: "X" })).toMatchObject({ ok: true });
  \`\`\``),
          direct("tests-tunings", `- **Pin rules, not tunings.** A tuned value (a budget, a retry count, a
  threshold) is passed in or derived from its constant, never written as a
  literal in the assertion. Otherwise the test breaks the day someone
  retunes, while the rule still holds.`),
          direct("tests-interface", `- **Assert through the interface.** An internal is asserted only when it is
  the contract, and the test's title says so. A behavior-preserving rewrite
  leaves the test green, or the test is mirroring the implementation.`),
          direct("tests-unit", `- **A unit test touches no network, model, real clock, or live \`claude\`
  process.** A function that needs one is not the unit; inject the seam.
  A real git repo in a temp dir is fine: git is the substrate flume
  decides from, and a mocked git would re-author its behavior by hand
  (\`engineering.md\`, *A seam gate reads what the real writer wrote*).`),
          direct("tests-not", `- **Not a test's job:** a speed promise (measure it), model output (that is
  what judges are for), a library's own behavior, glue.`),
          direct("tests-red", `- **A red is always real.** Never retry it or argue with it.`),
        ),
      ),
    },
    {
      name: "comments",
      when: "writing a code comment, or trimming existing ones",
      prose: doc(
        sectionOf(
          "Comments",
          orient("comments-about", `The reader is the next agent, very likely a fresh \`claude -p\` tick with no
memory. Test every line: would that agent make a mistake without it? Yes,
keep it. No, cut it. Expiry predicates, counts and citation tokens are the
rule's (\`engineering.md\`, *Narration is the ladder's bottom rung*).`),
          direct("comments-keep", `- **Keep** what the code cannot show: an invariant the types cannot express;
  a rule set by another system (git, pnpm, Node, the Claude CLI; a
  platform fact's home is \`platform-facts.md\`); a workaround with its
  removal trigger; a deliberate trade-off, in one line.`),
          direct("comments-cut", `- **Cut** restatement of the code; change history; an \`Extracted from
  <file>\` note; divider banners (a section label stays, as a plain label);
  \`@param\` / \`@returns\` lines that only repeat the TypeScript type. Git holds
  the story.`),
          direct("comments-dates", `- **Keep a date or version that belongs to another system's contract**
  (a minimum git version, a Node API landing); cut one that narrates history.`),
          direct("comments-directives", `- **Never touch a directive comment**: \`@ts-*\`, \`/// <reference …>\`,
  \`eslint\` / \`prettier-ignore\`, \`c8\` / \`istanbul\` hints, a \`#!\` line.`),
          direct("comments-trim", `When **trimming** existing comments:

- Delete whole sentences; never reword or shorten a sentence that stays. A
  sentence that fuses history with a constraint stays whole.
- A comment stays on the code it sat on.
- Words are removed, never added.
- A constraint a type or test could enforce is handed back as a finding
  (quoted, with the rung it belongs on), never converted inside a comment-only
  trim.
- Unsure? Keep it.`),
          direct("comments-new", `Writing new code: one line of why, never a paragraph of what.`),
        ),
      ),
    },
    {
      name: "zod-optionality",
      when: "declaring a Zod field optional, nullable or nullish",
      prose: doc(
        sectionOf(
          "Zod optionality",
          direct("zod-shapes", `Three shapes with distinct meanings. Under \`exactOptionalPropertyTypes\`
the type side tells them apart too:

- \`.optional()\`: may be absent, never null.
- \`.nullable()\`: always present, may be null.
- \`.nullish()\`: absent or null.`),
          factOf({
            key: "zod-nullable-optional",
            claim: "`.nullable().optional()` parses exactly as `.nullish()` does",
            detail: `Chained in either order, the pair accepts and rejects the same inputs as
\`.nullish()\` and returns the same data, while reading as if it meant
something else. Never chain them; write \`.nullish()\`.`,
            source: `probe on this host, zod 4.4.3 under node 24.21.0, 2026-12-10: \`{}\`, \`{ v: null }\`, \`{ v: undefined }\`, \`{ v: "x" }\` and \`{ v: 1 }\` parsed identically through \`.nullable().optional()\`, \`.optional().nullable()\` and \`.nullish()\`.`,
          }),
        ),
      ),
    },
    {
      name: "read-modify-write",
      when: "reading a JSON file on disk, changing it, and writing it back",
      prose: doc(
        sectionOf(
          "Read-modify-write of a file on disk",
          orient("rmw-about", `Disk is truth, and every state file is JSON a parser reads back.`),
          direct("rmw-raw", `- **The base of a write is the raw stored object, never a parsed view.** A
  schema strips keys it does not declare and fills defaults for keys that
  were absent. Writing a parsed view back silently drops a field another
  writer owns and persists a default as if someone chose it. Lay the
  caller's change over the raw object, then validate the result.`),
          factOf({
            key: "json-round-trip",
            claim: "What crosses disk is a JSON round trip",
            detail: `A \`Date\` comes back a string, a \`Set\` or \`Map\` comes back \`{}\`, and an
\`undefined\` field comes back absent. Declare the on-disk shape in those
terms; never hand an in-memory type to \`JSON.stringify\` and assume the
reader gets it back.`,
            source: `MDN, \`JSON.stringify()\` (retrieved 2026-12-10): https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/stringify; probe on node 24.21.0, 2026-12-10: \`{ d: new Date(0), s: new Set([1]), m: new Map([[1, 2]]), u: undefined }\` stringified to \`{"d":"1970-01-01T00:00:00.000Z","s":{},"m":{}}\`.`,
          }),
        ),
      ),
    },
    {
      name: "caps-and-counts",
      when: "capping a list, or reporting the first N of something",
      prose: doc(
        sectionOf(
          "Caps and counts",
          orient("caps-about", `A cap is fine; a cap that reads as the whole set is a lie (\`engineering.md\`,
*Loud or nothing*).`),
          direct("caps-length", `- A capped array's \`.length\` is "how many I kept", never "how many there
  are". Carry the total beside the slice.`),
          direct("caps-overfetch", `- When the total is not otherwise known, over-fetch by one (\`limit + 1\`) and
  report saturation as "at least N", never as N.`),
          direct("caps-prose", `- **This governs prose output too.** A log line, verdict, or rendered prompt
  that names the first N of something says \`+K more\` for the rest; an
  audit or sweep that walked less than it claims names what it skipped.`),
        ),
      ),
    },
    {
      name: "guards-and-gates",
      when: "enabling a new gate or guard, or declaring an answer over an enum",
      prose: doc(
        sectionOf(
          "Guards and gates",
          direct("guards-bypass", `- **Before enabling a guard, write its bypass and watch it refused.** A gate
  that reads as covering a shape it never sees is worse than none: nobody
  re-checks a file the gate blessed. Ship the bypass as the gate's test.`),
          direct("guards-allowlist", `- **Declare an answer over an enum as an allowlist**, never a denylist. A
  denylist admits every variant that does not exist yet from the moment it
  lands; an allowlist refuses the new one until someone decides.`),
        ),
      ),
    },
  ],
});
