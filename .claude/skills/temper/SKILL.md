---
# temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file.
name: "temper"
description: "Use when operating the temper gate on this harness — running `temper emit`, `temper check` or `temper explain`, reading a temper finding, deciding whether to fix a member or challenge its contract — or before adding to or restructuring the harness."
---
# Operating the temper gate

`temper` is one gate over a Claude Code harness, placed wherever the harness is
authored, changed, or used. This skill is how to *operate* that gate. It carries no
opinion about what a good harness is — that lives in the SDK program's contracts,
which you bind, extend, or fork.

## The nouns

- A **member** is one artifact of the harness — a rule, a skill, a hook, a setting —
  of exactly one **kind**, the type that says where its file lives and what it holds.
- A **contract** is the set of **clauses** bound over a kind; each clause is one
  decidable check with a severity, `required` or `advisory`.
- A **requirement** is a named job the harness must do, with prose saying what it is
  for; a member fills it through a `satisfies` edge.
- An **edge** is a typed reference from one member to another, carrying why it points
  there. A **pattern** is a unit of members a constructor emitted together.
- The **program** under `.temper/` declares all of it; `emit` compiles it into the
  **projections** Claude Code loads and the **lock** `check` judges them against.

## Run the gate

Run temper the way this harness's `temper` rule names it — the command its gate hooks
run. The commands below write it `temper`.

- `temper install` — the one on-ramp: a discovery report, then one question
  (represent this project as a temper program? — every answer flag-spelled, e.g.
  `--yes`, no invisible state). Yes lifts the harness into an SDK program, runs the
  first `emit`, and places the session-start hook, guard hook, schema modeline, and
  managed-by notes; no wires the session-start hook alone. Re-running converges: an
  unchanged harness is a no-op.
- `temper emit` — compile the program into its projections and lock. Change the
  module or prose file that owns a member, then emit; never edit a projection, since a
  direct edit is drift that `check` and `guard` report.
- `temper check .` — the gate, run at the harness root. It validates two greens: every built-in
  contract is itself admissible, and every artifact conforms to the contract for its
  kind. It exits non-zero on a `required`-severity violation; add `--deny-advisories`
  to also fail on advisory ones.
- `temper explain` — the harness as it stands, read live from the current program, so
  it is never stale between an edit and an emit. It is a read and never prompts.
- `temper schema --kind <kind>` — emit the active contract as an editor JSON Schema,
  the same gate shifted to the keystroke.

## Ask what is contracted

`temper explain` with no target lists the harness's kinds, requirements and patterns,
each with the target to ask next. Then ask about the one your change touches:

- `temper explain kind:<kind>` — its counsel, its locus, and the clauses in force over
  it, each marked built-in or authored.
- `temper explain requirement:<name>` — its prose, the members that fill it, and what
  breaks when one changes.
- `temper explain pattern:<id>` — the members a pattern emitted, as one unit.
- `temper explain <member>` — its source, its edges, and what depends on it.

## Author a custom kind's layout

When a host document interleaves prose and typed members — a spec with its
invariants, a rule with its clauses — declare a **layout** on the kind and author
the document in place. A layout types the body's heading tree in three
primitives: **prose** (verbatim words), a **field section** (the heading naming a
field, whose span fills it: `## Depends on` fills `dependsOn`; a missing section
reads empty), and a **member collection** (a heading
whose child headings are each one member of a named kind). A field section the
kind marks as an edge field declares the member's edges, `satisfies` among them.

A layout has one face — the reader: the document is the authored home, so `check`
reads its members off the file and `emit` never regenerates it. Author the prose
and the members directly; declaring the layout is what puts that content under
the gate.

## Type a body

A body composed with `blocks()` is a sequence of typed blocks, each a member of an
embedded kind that its host kind `admit`s. `@dtmd/temper/patterns` ships a vocabulary
of nodes, each one piece of information with the edges it draws: a **section** heads
the nodes beneath it, at the level its position gives it; an **orientation** states;
a **directive** instructs (the only node with imperative force); a **route** links a
router line to its topic; a **procedure** says what done means, its steps and its
check; an **invariant** states its rule, why, the tell a violation shows and what
holds it (a **check**, an edge to the tool that executes the judgment; a review; the
**standards** beneath it, each an invariant with its own holder; or an explicit
none), and its **fix**, an edge to the procedure that restores it; a **fact** states
an external fact with its source, or is typed unverified with what is missing; and a **summary** is derived from the
invariants or facts it rolls up, so it cannot disagree with them. Any node may draw
**serves** edges, a list naming each requirement whose intent it carries. Compose a body with
`doc()` and `sectionOf()`; cite a member with a mention inside a node's words.

`admission()` is temper's opinion of where each node belongs: memory and rules
orient, instruct and summarize; a skill routes to its topics, or instructs and walks
a procedure when it stands alone; a rule also holds the invariants of its standards,
since it loads on the touch they govern, and only a topic holds facts. A node in a host that does not admit it, or untyped prose in an admitted
host, refuses at `emit`. Bind `vocabularyContracts` to make an invariant held by
nothing, and a fact typed unverified, a finding; bind `intentTrace` to make every invariant and directive name
the requirement it serves.

## Read a diagnostic

Each finding names its clause (the `code`, e.g. `skill.forbidden-keys`), the artifact
it is about, and what failed. A `required` finding blocks; an `advisory` one is a
recommendation. Ask `temper explain kind:<kind>` for the contract the clause belongs to.

## Change the harness

The method, whatever the harness:

1. **Find what is contracted near the change.** Run `temper explain`, then ask about
   the kind, requirement, pattern or member it names, before touching anything.
2. **Satisfy, extend, amend — and only then add.** Fill an existing requirement
   with a `satisfies` edge; failing that, extend the member that owns it; failing
   that, amend the requirement's intent. Add a new requirement last, and write its
   prose first.
3. **Declare intent before structure.** Say what a member is for before choosing its
   kind, its fields, or its edges.
4. **Read a finding as feedback on the contract.** A finding is a true positive by
   construction — the clause is decidable, so it never guesses. **Fix the artifact**
   when the contract is right; **challenge the contract** when the clause is wrong for
   this harness — tune its severity, change its parameters, or drop it, through the SDK
   program's `expect` overrides, compiled into the lock at `emit`. A softened clause is a contract
   change, and the diff says so out loud — never contort an artifact around a clause
   you disagree with. Unsure which is wrong? Surface it rather than guess.

### Anti-patterns

- **Editing a projection.** Change the owning module or prose file and re-run
  `temper emit`; a direct edit is drift.
- **A silent second owner.** A member that does a requirement's job without a
  `satisfies` edge to it splits the job with no record of who owns it.
- **An edge read as a foreign key.** An edge carries intent — why one member points
  at another — not only that the target exists.
- **One fact spelled twice.** State it in one member and reference it from the rest.

### Guards

This guidance is advisory: `explain` says what is contracted, never that the harness
is closed, and new members are expected.
