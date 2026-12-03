import { input, tool } from "@dtmd/temper";
import { direct, doc, invariantOf, orient, playbook, sectionOf, standard, summaryOf } from "@dtmd/temper/patterns";

/**
 * The engineering shape: how code enters this repository, as one playbook. Each section is
 * an invariant typed with its one-line rule, its why, the tell a violation shows and what
 * holds it; the sentences it entails follow it as directives, in its own words. The rule's
 * list is derived from the invariants, so it cannot disagree with the sections. Every topic
 * is a standard, so the playbook emits its rule alone: the rule loads when a session reads a
 * file in the trees it governs, carries each standard whole, and is the sweep's posture page.
 */

/**
 * The test runner a pin holder runs: an invariant a suite pin holds draws its `check` edge
 * here. The repository root's `packageManager` and `pnpm-lock.yaml` pin it.
 */
export const vitest = tool({ package: "vitest", bin: "vitest", project: "." });

/** flume itself, whose build judge holds an invariant no suite pin can: a test red at the base. */
export const flume = tool({ file: "src/cli.ts", name: "flume" });

// The citation pins: standards beneath `narration`, each held by the suite file that
// resolves one class of reference the ladder's carve-outs name, so a deleted symbol, page or
// heading cannot leave its citations standing.
const pin_commentCitations = invariantOf({
  key: "comment-citations",
  title: "A comment's citation resolves",
  rule: "A citation a comment in `src/`, `harness/` or `tests/` makes — a backticked identifier, a repo-relative path, a page name — names something that exists.",
  tell: "`commentCitations.test.ts` fails, naming the citation and its site.",
  held: { check: vitest, in: input(import.meta.url, "../../tests/commentCitations.test.ts"), says: "the `commentCitations.test.ts` pin." },
});
const pin_docComments = invariantOf({
  key: "doc-comments",
  title: "A shipped doc comment says what the engine holds",
  rule: "A doc comment the package's declarations ship names no one chain's vocabulary, restates no default the program holds, and names only surface the package has.",
  tell: "`docComments.test.ts` fails, naming the doc comment and what it carries.",
  held: { check: vitest, in: input(import.meta.url, "../../tests/docComments.test.ts"), says: "the `docComments.test.ts` pin." },
});
const pin_pageAnchors = invariantOf({
  key: "page-anchors",
  title: "A page's citation resolves",
  rule: "A link's `#fragment`, a `§ N` on a `docs/` page, and a section cite or backticked identifier on an interface page resolve against the page or surface they name.",
  tell: "`pageAnchors.test.ts` fails, naming the citation and its site.",
  held: { check: vitest, in: input(import.meta.url, "../../tests/pageAnchors.test.ts"), says: "the `pageAnchors.test.ts` pin." },
});
const inv_narration = invariantOf({
  key: "narration",
  title: "Narration is the ladder's bottom rung",
  rule: "Every check lives at the most deterministic layer that can express it \u2014 a **type**, then a **test or pin**, then a **gate**, and only at the bottom, **prose** (a doc comment, a rule, a prompt paragraph, a PROTOCOL line).",
  why: `A defence that lives only in prose is one forgetful tick from
being no defence at all; leaving it there when a rung above is available is
a choice to keep it fragile.`,
  tell: "prose asserting what a type, pin or gate already holds; a directive restated in a prompt and a rule; an expiry with no actor named to retire it.",
  held: { standards: [pin_commentCitations, pin_docComments, pin_pageAnchors], review: "the sweep's read for the rest." },
});
const inv_derivedState = invariantOf({
  key: "derived-state",
  title: "Derived state is computed, never restated beside its source",
  rule: "A value computable from existing state enters the tree as a computation, never a second stored copy kept in sync by discipline.",
  why: `These files are re-injected verbatim into every tick, so a restated
fact is both a per-tick token tax and a second thing that can go stale
against the source it paraphrases.`,
  tell: "two fields updated together; a tick-written file listing what another on-disk artifact already holds; a sync step.",
  held: { review: "the sweep's read." },
});
const inv_engineReports = invariantOf({
  key: "engine-reports",
  title: "A fact the engine holds is reported, never rediscovered",
  rule: "Any value the engine computes or decodes that changes what it does next \u2014 a set that gates selection, the tip it read, a usage line it already parsed, a path rule it keys files by \u2014 is on a surface a chain reads: `TickResult` for the handoff, the tick verdict for disk, the API for helpers.",
  why: `A rebuilt copy reads as mechanism, so nothing re-litigates it, and it
fails silently the moment the engine changes shape.`,
  tell: "a chain re-parsing, copying or inferring a fact the engine holds; dispatch state on no reporting surface.",
  held: { review: "the sweep's consumer-restatement lens (`posture-sweep.md`)." },
});
const inv_loudOrNothing = invariantOf({
  key: "loud-or-nothing",
  title: "Loud or nothing",
  rule: "No path silently degrades, reconciles, or **proceeds over an unresolved input**.",
  why: `A degraded input produces a confident wrong answer, which costs more
than the failure it was avoiding.`,
  tell: "a placeholder for content that failed to resolve that nothing downstream refuses; a degraded path with no cited bound.",
  held: { review: "the sweep's read." },
});
const inv_nonVacuous = invariantOf({
  key: "non-vacuous",
  title: "A green verdict is proven non-vacuous",
  rule: "A **vacuity pin rides every judge test**: assert the judged set was populated \u2014 `n > 0` of the thing the test exists to judge \u2014 *before* asserting the verdict.",
  why: `A judge whose input set collapses to zero keeps passing. Green over nothing
is the failure mode that hides longest.`,
  tell: "a judge test with no `n > 0` assertion before its verdict; a test title its body does not assert.",
  held: { review: "the sweep's read; vacuity pins where a judge test carries one." },
});
const inv_seamGate = invariantOf({
  key: "seam-gate",
  title: "A seam gate reads what the real writer wrote",
  rule: "An **agreement gate drives the real producer's output through the real consumer** \u2014 the actual writer runs and the actual reader decodes what it wrote, however much cheaper a hermetic fixture would be.",
  why: `A check whose claim is "the two sides of a seam agree" proves nothing when
both sides come from the same hand. Comparing a writer against its own prior
output pins self-agreement; driving a reader over hand-authored fixtures
re-authors the writer's vocabulary by the tester's hand. Either way a
one-sided change ships green.`,
  tell: "an agreement test fed hand-authored input, or a writer compared against its own prior output.",
  held: { review: "the sweep's read." },
});
const inv_fixShipsItsTest = invariantOf({
  key: "fix-ships-its-test",
  title: "A fix ships the test that would have caught it",
  rule: "Every defect fix includes a test that **fails on the pre-fix tree** \u2014 a platform fix with the input that reproduced it, a seam fix with its agreement case, a false green with its real assertion.",
  tell: "a `tests[]` line already green at the base (`green-on-base`).",
  held: { check: flume, in: input(import.meta.url, "../../harness/judge.ts"), says: "the build judge: every `tests[]` line green on the merged tree and red at the base." },
});
const inv_fixAtTheMechanism = invariantOf({
  key: "fix-at-the-mechanism",
  title: "The fix lands at the mechanism",
  rule: "The preferred fix generalizes the mechanism until the case stops being special.",
  why: `A special case layered on shared infrastructure — a tool name hardcoded
inside a generic helper, a branch on one caller threaded through shared
code — is the signature of a change pitched too shallow.`,
  tell: "a branch on one tool name, caller or path inside code generic over its type.",
  held: { review: "the sweep's read." },
});
const inv_oneJob = invariantOf({
  key: "one-job",
  title: "A module is one job",
  rule: "A module holds one job, named by its file and stated by its header.",
  why: `Seams stay sound while files accumulate, because nothing re-reads a
module for what it has become; a job appended today is the module someone
cannot find tomorrow.`,
  tell: "a header that disclaims what its body carries; one helper or shape spelled in three modules; a second copy of a sequence.",
  held: { review: "the sweep's cohesion lens (`posture-sweep.md`)." },
});
const inv_exportEarnsConsumer = invariantOf({
  key: "export-earns-consumer",
  title: "An export earns its consumer",
  rule: "An entry in `src/index.ts`, or any widened visibility, needs a caller outside its own module (a test counts) **or** its place in the package's public surface as declared API.",
  why: `Public surface with no consumer is residue: an export born as scaffolding
outlives its scaffold and becomes API someone must excavate later.`,
  tell: "an `src/` or `harness/` export nothing outside its module reaches.",
  held: { check: vitest, in: input(import.meta.url, "../../tests/exportConsumers.test.ts"), says: "`exportConsumers.test.ts` over the `exports` map; LSP references beyond it." },
});
const invariants = [inv_narration, inv_derivedState, inv_engineReports, inv_loudOrNothing, inv_nonVacuous, inv_seamGate, inv_fixShipsItsTest, inv_fixAtTheMechanism, inv_oneJob, inv_exportEarnsConsumer] as const;
export const playbook_engineering = playbook({
  name: "engineering",
  description:
    "The engineering shape of this repository: each rule code here must hold, one section per rule. Use before adding or changing code under src/, harness/, tests/, bin/, scripts/ or examples/, and when a sweep, review or entry cites one of its sections.",
  satisfies: { rule: ["engineering-posture"] },
  trigger: { paths: ["src/**", "harness/**", "tests/**", "bin/**", "scripts/**", "examples/**", "docs/**", "README.md", ".flume/chain.ts"] },
  facts: doc(
    sectionOf(
      "Engineering shape",
      direct("about", `How code enters this repository — the form standard plan derives against and
build ships to. \`engine-boundary.md\` governs *where* a change belongs; this
page governs *what shape it takes* once it belongs here.`),
      orient("index", `Each line below is one rule. Its full section follows on this page, and a
\`per\` cites that section.`),
      summaryOf(
        "rules",
        invariants,
        (node) => `**${node.title}.** ${node.rule}`,
      ),
    ),
  ),
  topics: [
    {
      name: "narration",
      when: "writing a comment, a doc header, a rule or other prose",
      prose: standard({
        invariants: [inv_narration],
        after: [
          direct("narration-1", `- Prose is where intent lives **while nothing mechanical can hold it yet**.
  It is a queue for the ladder, never an archive beside it.`),
          direct("narration-2", `- When a property gains its type, pin, or gate, the prose that hand-held it
  **shrinks to a pointer in the promoting commit**. Prose asserting a property
  a test now pins is residue fileable against this section.`),
          direct("narration-3", `- A directive repeated in a prompt *and* a rule is drift: the rule is the
  home, the prompt points at it.`),
          direct("narration-4", `- **A shrink is not complete until the facts the removed prose was covering
  for are re-homed.** A doc comment shrunk to a pointer may have been the only
  citation a sibling site in the same file was leaning on; the promoting
  commit moves that cite to the site that decides on the fact, or the shrink
  has orphaned a claim while looking like tidying.`),
          direct("narration-5", `- **Narration that anticipates its own obsolescence names both the trigger
  and the actor that retires it.** "Unpin when X", "revisit after Y", "for
  the v0.N line" — each is a decision carrying an expiry predicate. A
  checkable predicate belongs a rung up: a pin, a gate, or a named sweep
  lens. An uncheckable one names, in the prose itself, who retires it and in
  which commit. An unowned trigger is how a scoped decision outlives its
  scope silently, in a form that still reads as current.`),
          direct("narration-6", `- **Prefer the condition to the era.** Prose scoped to a window that closes
  ("for the current line", "until the migration") goes stale the moment the
  window does, and nothing re-reads it. State the condition that would
  change the decision, so a sweep can evaluate it.`),
          direct("narration-7", `- **A count is a meaning, never a token.** A comment or page that counts
  or names the target of a set the program holds — "every caller but one",
  "the two notes" — stays on the bottom rung by construction: no suite arm
  resolves it, and no sweep files the family. A stale count is corrected in
  the commit that notices it, and a note about one cites this bullet.`),
          direct("narration-8", `- **The ladder governs the engine's behavior, and stops there.** Prose about
  the harness itself — a rule page, PROTOCOL, a prompt, \`spec/\` — is held by
  its authors and is never promoted into the suite. A check on how the
  harness's own prose is written is harness governance, which this page does
  not administer; a suite that reads prose against prose is that governance
  wearing engine discipline, and every section here becomes a generator
  against it. Three carve-outs, each reading prose against the program rather
  than against prose. A doc comment reachable from the \`exports\` map's
  \`.d.ts\` is the hover text a chain author reads, so it is engine surface and
  may be pinned for what it says. A page under \`docs/\` or the README that
  states what a shipped interface does — a verb's exit codes, a runner's
  operations, the files a verb writes — is the surface a consumer reads
  before the hover text, so it may be pinned for what it says against the interface it describes,
  and never against another page — for a declaration, down to what an
  author types by hand: each field the package ships and the level beneath
  it, never a consumer's own keys: a passage that
  restates a rule page is prose against prose and stays with its authors. A
  page name such a passage cites resolves on disk, as a page name does
  anywhere, so a note that names its neighbour in a series names one that
  exists.
  And a reference in a comment is not prose when it is a token the working
  tree or the program can answer, read as the token and never its meaning —
  that predicate is the rule, and the classes the suite resolves today are
  its instances: a backticked identifier or a backticked repo-relative path
  in \`src/\`, \`harness/\`, or \`tests/\`, where the program reaches, and a
  backticked identifier on a page that states what a shipped interface does
  — the authoring page, the CLI page, the README — resolved against the
  package's exports, while a migration guide or a survey names retired
  surface on purpose and is out by construction; a \`*.md\`
  page name, with or without backticks, in any tree the sweep domain names,
  since a filename resolves on disk and is never a sentence; the \`#fragment\`
  a markdown link carries into such a page, which resolves against that
  page's own headings the way a \`per\` cite already does; the section half of a \`\` (\`page.md\`, *Section*) \`\` or
  \`\` (\`page.md\`, "Section") \`\` pair, italicized or quoted, with or without
  the parenthetical and the comma so long as the emphasized half sits
  adjacent to the page name, resolved against that page's headings, bolded bullet leads, and a bolded lead opening a
  blockquote line, exact after backtick normalization — no prefix arm, so
  an abbreviation is a rewrite, not a match; and a \`§ N\` cross-reference on
  a \`docs/\` page, resolved against that page's own numbered headings where
  it has any and left as prose where it has none. A pin may resolve each against the declarations those trees
  hold and the working tree, so a deleted symbol, a renamed page, or a
  renumbered section cannot leave its citations standing. A class this predicate admits and the suite does not yet resolve becomes a
  plan entry when a drift in that class has been measured on the tree, and
  the arm ships with the respelling it found; a class with no measured drift
  stays unresolved, because precision is not itself a finding and every arm
  is a generator of the next.
  An identifier the citation pairs with a path, \`\` \`name\` (\`src/file.ts\`) \`\`,
  resolves in that file — an all-caps name included; the capitals fence is
  for a span standing alone in prose, and a pair has already claimed a
  declaration at a home: where a declaration lives is the token's fact, not
  its meaning, and a split that moves the job moves the pair or is caught.
  A path named on its own is context, and no pair is read into it; nor is a
  pair whose path is a \`*.md\` page — no declaration lives in a page, so the
  identifier resolves repo-wide and the page against disk.
  A test's title carries the page-name arm alone: a title is a string
  literal, and a literal is itself a resolution arm, so an identifier in a
  title would resolve itself; only the \`*.md\` name, read against the working
  tree, can bite there. Prose the package never ships, read for what it says,
  stays with its authors.`),
        ],
      }),
    },
    {
      name: "derived-state",
      when: "storing or restating a value another value already determines",
      prose: standard({
        invariants: [inv_derivedState],
        after: [
          direct("derived-state-1", `Two copies of one
truth is a bug class no compiler checks, and the copy always wins the
argument it should lose — it reads as authoritative while being stale.`),
          direct("derived-state-2", `- In code: a field derivable from other fields is a getter, not storage.
  Caching a derivation is the sanctioned exception, taken for a measured
  cost, with one home and one invalidation.`),
          direct("derived-state-3", `- **In artifacts, the same bar.** A tick-written file restating what
  another on-disk artifact already holds — a queue listing beside
  the ledger, a question listing beside \`questions/\`, a HEAD sha
  beside git — is the same defect wearing prose. The artifact that owns the
  fact is the only one that states it; everything else points.`),
          direct("derived-state-4", `- The test is ownership, not convenience: if regenerating the copy from its
  source would be mechanical, the copy should not exist.`),
        ],
      }),
    },
    {
      name: "engine-reports",
      when: "a consumer or hook would re-derive a fact the engine already holds",
      prose: standard({
        invariants: [inv_engineReports],
        after: [
          direct("engine-reports-1", `The bar above does not stop at the package boundary. What the engine keeps only in
memory, a chain cannot read and will rebuild.`),
          direct("engine-reports-2", `- Internal state that affects dispatch and appears on no reporting surface is
  residue fileable against this section — before a consumer hits it, not
  after.`),
          direct("engine-reports-3", `- **A chain restating an engine fact is evidence against the engine, not the
  chain.** Re-parsing an agent stream the engine already decoded, copying a
  filename rule the engine owns, inferring whether a phase ran from the shape
  of its commit: each is a fact the engine failed to hand out. The finding is
  filed here, and the chain's copy is deleted in the adopting commit.`),
          direct("engine-reports-4", `- Reported means a **fact, never a verdict**. The engine says what it skipped
  and why; what to do about it stays the chain's (\`engine-boundary.md\`).`),
        ],
      }),
    },
    {
      name: "loud-or-nothing",
      when: "handling a failure, a fallback or an unresolved input",
      prose: standard({
        invariants: [inv_loudOrNothing],
        after: [
          direct("loud-or-nothing-1", `A failure the harness can detect is an error at the point of
detection, not a marker downstream consumers must remember to inspect.`),
          direct("loud-or-nothing-2", `- A substituted placeholder standing in for content that failed to resolve is
  a silent degradation unless something downstream **refuses** on it.`),
          direct("loud-or-nothing-3", `- A degraded-but-proceeding path is declared and cited at the site, with the
  refusal that bounds it named — never left looking like an accident.`),
        ],
      }),
    },
    {
      name: "non-vacuous",
      when: "writing a test or gate that asserts a verdict or an absence",
      prose: standard({
        invariants: [inv_nonVacuous],
        after: [
          direct("non-vacuous-1", `- A test that passes over zero of its subject is not a
  test, and is residue fileable against this section.`),
          direct("non-vacuous-2", `- A gate whose selection may legitimately be empty asserts the empty case
  **explicitly**, in its own test. Vacuous-by-design is spelled, never
  inherited.`),
          direct("non-vacuous-3", `- **A test's title is a claim its body asserts, in the stated direction.** A
  title naming a subject the body never exercises as titled — "both throw"
  over a \`not.toThrow\` — is the same failure with \`n > 0\`: the pin fired and
  the subject was wrong. A \`pins[]\` line buys exactly a title, so a mislabelled
  test reads as covering a property it never touched. Fileable against this
  section wherever a build or sweep tick reads one.`),
        ],
      }),
    },
    {
      name: "seam-gate",
      when: "testing agreement between a writer and a reader across a seam",
      prose: standard({
        invariants: [inv_seamGate],
        after: [
          orient("seam-gate-1", `- Standing instances in this repo: whatever renders a schema for a prompt
  against whatever enforces that schema at parse time; whatever declares a
  fence against whatever enforces it; a changelog against the diff it
  describes.`),
          direct("seam-gate-2", `- **The fixture reaches the whole output the pin claims.** A pin over a
  producer's full set — every file a verb writes, every field a renderer
  emits — asserts first that the input it handed the producer can produce
  that set, because a populated set narrower than the claim passes \`n > 0\`
  and reads as complete. A skeleton written into a repository with no
  commit is the field-paid shape.`),
          direct("seam-gate-3", `- **The scope is agreement claims only.** Refusal and shape tests keep their
  hand-authored input — a real writer cannot produce the malformed input a
  reader's refusal is tested on.`),
        ],
      }),
    },
    {
      name: "fix-ships-its-test",
      when: "fixing a bug",
      prose: standard({
        invariants: [inv_fixShipsItsTest],
        after: [
          direct("fix-ships-its-test-1", `The entry's \`tests[]\`
names it and the commit body says what it pins.`),
          direct("fix-ships-its-test-2", `- A fix derived from a downstream report does not ship until the report's
  **repro is reduced to a case this suite runs**. A fix aimed at a described
  symptom instead of a reproduced one is a guess.`),
          direct("fix-ships-its-test-3", `- A fix whose regression genuinely cannot be pinned decidably says so out
  loud in the commit body — the named exception, never the default.`),
          direct("fix-ships-its-test-4", `- A defect only one host exhibits ships its case gated to that host; the
  lane that runs there is the proof, the case need not red on the build
  host's base, and the commit body names the lane.`),
        ],
      }),
    },
    {
      name: "fix-at-the-mechanism",
      when: "fixing a defect one path or one case exposed",
      prose: standard({
        invariants: [inv_fixAtTheMechanism],
        after: [
          direct("fix-at-the-mechanism-1", `- A branch on a *specific instance* inside code that is otherwise generic
  over its type is residue fileable against this section.`),
          direct("fix-at-the-mechanism-2", `- Detection a sibling surface already performs is **shared, never
  re-derived** beside it.`),
          direct("fix-at-the-mechanism-3", `- A divergence that genuinely is the right depth is declared and cited at the
  site.`),
        ],
      }),
    },
    {
      name: "one-job",
      when: "adding a function, module or helper, or growing a module",
      prose: standard({
        invariants: [inv_oneJob],
        after: [
          direct("one-job-1", `Cohesion
is not size — a long module holding one job is fine — but a module past
which a second job was appended rather than homed is the shape autonomous
ticks produce by default, and this section is how the sweep sees it.`),
          direct("one-job-2", `- A module whose header disclaims what its body carries — "the assembly
  point, and nothing else" above ninety lines of gate logic — is residue
  fileable against this section, and the fix is the split the header
  already implies.`),
          direct("one-job-3", `- A job the tree gives no file to — a type every sibling imports from the
  module that happens to hold it, an I/O family fronting an orchestrator —
  is a cycle waiting to be named. It moves to the file its name is.`),
          direct("one-job-4", `- A helper spelled in three modules has one home; a request, site, or
  verdict shape spelled three ways by three siblings has one vocabulary.`),
          direct("one-job-5", `- A second copy of a sequence — two legs that spell the same steps and
  differ only in how they return — is one function with two callers.`),
          direct("one-job-6", `- **A split re-homes the citations it strands.** A comment naming the old
  file for a fact that moved with the job still resolves — the citation pin
  reads the token, never its meaning, and the old file still exists — so the
  pointer is the split's to move, in the same commit, or the split has left a
  green citation at the wrong door.`),
          direct("one-job-7", `A finding under this section is **debt until it recurs or bites**: the
refactor is behavior-free, so it queues only when the shape can change
behavior or hide a failure, when it violates a phrase this page changed inside
the window, or when the same family is noted three times
(\`spec/harness.md\`, *The sweep procedure*). When it does queue, the entry
names the target shape — which file takes which job — so build moves code
rather than judging it, and the typecheck, the suite, and the export and
citation pins hold the move.`),
        ],
      }),
    },
    {
      name: "export-earns-consumer",
      when: "adding or keeping an export",
      prose: standard({
        invariants: [inv_exportEarnsConsumer],
        after: [
          orient("export-earns-consumer-1", `- Over the package's exports the verdict is mechanical: the suite resolves
  every \`src/\` and \`harness/\` export against the \`exports\` map and
  cross-module references through the TypeScript program, and an unearned
  export reds the default lane. Reachability reads type positions only — a
  helper a public method calls is not public surface for having been called.`),
          direct("export-earns-consumer-2", `- Beyond that pin, an absence verdict never rests on a bare text search.
  Confirm a dead-symbol finding with a search that resolves symbols — LSP
  references (\`code-navigation.md\`), a host prerequisite
  (\`platform-facts.md\`, *nvm scopes global packages to one node version*) —
  never a plain no-hits. A host without the instrument leaves the verdict
  unmade, never approximated by grep.`),
        ],
      }),
    },
  ],
});
