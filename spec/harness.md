# The harness package

Flume ships two things. The **engine** (`@dtmd/flume`) is mechanism: ticks,
worktrees, gates, verdicts, pickability, reported facts, and nothing a second
implementation would want to choose differently (`.claude/rules/engine-boundary.md`).
The **harness package** is flume's opinion about how to run it: the plan slices,
the build phase, their prompts and discipline, the entry extension, the judges,
and the records — shipped beside the engine in the same npm package, adopted by
declaring an environment against it. This file is the harness package's
contract. The engine's own contract is the rest of `spec/`.

The package sits above the engine and below a consumer's declaration:

- The engine imports nothing and knows nothing of the package.
- The package imports the engine and versions with it: an engine minor that
  breaks the chain surface lands with the harness change that absorbs it, so a
  consumer's upgrade is one version bump.
- A consumer imports the package, writes one declaration, and pins one version.
  It never carries a copy of the package's chain, prompts, or judges.

## What the package owns

The package's chain factory returns a complete `Chain` from a declaration. It
owns, and a consumer does not write, one subsection each:

### The phases

Three plan slices — `plan-inbox`, `plan-derive`, `plan-sweep`,
one job each, each running whenever its own window is live — and `build`,
fanout, one entry per worktree. A consumer enables or disables slices; it does
not re-author them. Every phase is a worker: none waits on another's turn, and
what keeps two from treading on each other is mechanism the engine holds — the
entry claim, the ship lock, one file per entry (`spec/pending.md`, *Claims — an
entry in flight is left alone*; `spec/loop.md`, *The ship lock and the worktree
lock — sibling ticks take turns at git*) — never an order the package imposes
on the baton. How many run at once is the consumer's budget,
`supervisorPolicy.maxTicks`, which this repo declares and the package leaves at
the engine's default of one. **Build is declared first**, the plan slices after
it and the sweep last of those: declared order is the priority when the budget
is short, and at the default budget that order is the whole schedule, so the
product outranks insurance for every consumer that declares nothing.

A slice is made live by unrouted work, never by a signal alone: a record
committed to a queue, a spec commit past the derive cursor, a commit past the
sweep stamp. A record is read from the tip, as the drain that routes it is,
because the tick's worktree is cut from the tip: a file on the shared disk the
tip does not hold is work the woken tick cannot route, and it would wake the
slice again after every tick that could not. A
tick that runs and files nothing is the shape this sentence exists to refuse.
The drain files by the sweep's bar (*The sweep procedure*, *Routing*). An observation a build note carries becomes an entry when the
defect can change behavior, hide a failure, or leave a vacuous verdict over
load-bearing machinery; a shape a declared posture page rules is not debt is
neither noted nor counted (*Routing*); anything else is an accepted-debt line
in the plan commit body, and a family noted three times files once — counted over
every plan commit body, unbounded, because the count self-terminates: a
filed family stops being re-noted, and a bounded window is how a family
re-noted twice per window never files. A blocker or a park is not an
observation and routes as it always has. Without the bar every
shipped entry spawned the next through its own note, and the queue filled
with work nothing asked for.

**An operator's record outranks the next build entry.** Build's
`shouldRefill` closes a wave's refills once trunk has gained a record under
the inbox directory since the wave began (`spec/worktrees.md`, *A refill asks
the chain*). The entries in flight settle, so the record waits for the
longest of them and never for the rest of the queue. The handoff wakes the
inbox slice and not build while an inbox record stands on the tip, whichever
phase just ran (*The default `handoff`*), so no wave opens over a standing
record: the declared order runs build ahead of every slice, and a wave opened
there would be cut from a queue the record may re-plan. A record the drain
cannot route therefore holds build back until the operator acts on it, and
the run hibernates with the record standing rather than building past it. A
run's first tick follows no handoff, so a baton that already has build awake
opens one wave over a record that was standing at launch. That wave is the
bound. An operator who files a record before launching wakes the drain, not
build. The rule keys on the
inbox directory alone. Build notes and the friction channel are written by
build's own ticks, so keying on them would close every wave at its first ship,
and they drain after the wave as before. The policy holds while the inbox
slice is enabled. A consumer that disables the slice disables the policy with
it, and the declaration carries no other switch.

**The package orders the queue** (`Chain.order`, `spec/chain.md`): work under
an operator's goal first, in the goals' order, together with everything that
work is `blockedBy`; then work behind which the longest chain of other work
waits; then oldest filing; then tag. Nothing a producer files carries a rank,
and where an entry came from never orders it — a downstream report is urgent
because the operator names it in a goal. Product outranks insurance through
the declared phase order above, which spends a short budget on build before
the sweep, never through the queue.

Two orderings the serial baton used to carry are mechanism now. A refused
entry is not re-picked before the drain reconciles it: the refusal keys on the
entry as declared, and stands until a producer rewrites or drops it (*The
default `handoff`*). And a finding two producers file at once is folded, not
refused: the drain amends the entry that covers it rather than filing a
sibling, and one that reaches build first costs a clean-exit record the next
drain drops (*The gates the discipline needs*).


### Goals and decomposition

An operator states a goal as an inbox record: what something outside the loop
waits on — spec sections, entries, or a description — and where it ranks among
the goals standing. plan-inbox files it as a root `group` carrying that rank,
and re-ranks standing goals when a record says so; a goal's rank is the only
rank in the queue. A goal leaves the queue when its last descendant ships.

Plan decomposes. Derive files the work a goal needs beneath it as `work`
entries, with `step`s where one session should carry several tracked parts,
and declares complete `blockedBy` across them: the order is computed from that
structure, so a missing dependency is a wrong order no gate sees. A `work`
entry is one session's job; finer structure is steps, never more sessions.


### The sweep procedure

The package ships how `plan-sweep` applies posture pages to code that already
exists. A consumer declares the domain and the pages; the pages hold the
standard, including any lens beyond their own sections, and the procedure is
the package's.

- **The frontier is read off git.** Commits past the stamp that touch the
  domain put their modules in it. A range that changes a posture phrase puts the
  whole domain in it, because a changed phrase has been applied to nothing yet,
  and the window carries the sentences each touched page changed. A phrase is
  compared as a sentence: the page is cut at every blank line, each piece has
  its runs of whitespace, line breaks included, folded to one space, and is
  then cut after each sentence's closing punctuation — so a heading, which
  carries none, stands as a phrase of its own rather than joining the
  sentence after it. A re-render that only reflows a page — a wrap moved, a
  paragraph split between two sentences, a list re-indented — changes no
  phrase, and a sentence whose words changed does. A sentence moved word for word from one
  declared posture page to another changes no phrase, so a range whose posture
  edits are only reflows and such moves arms nothing; a sentence arriving from,
  or leaving to, a page outside the declared set is a change.
  Spec lines a commit deleted put every site still asserting them in it,
  searched once per rotation behind a cursor of their own.
- **A neighborhood is a frontier module read with its immediate imports.** A
  tick sweeps neighborhoods until its budget line puts the rotation down and
  records each module it read as covered. Covered is settled for the rotation:
  no later tick re-sweeps it.
- **The rotation closes when the frontier empties**, stamped at the tip its
  window was drawn from. A quiet tree closes in one tick.
- **A finding counts only when verified on disk that tick**, cited by symbol
  and line, and never against a divergence the site declares and cites as
  deliberate.
- **Routing.** A defect that can change behavior, hide a failure, or leave a
  vacuous verdict over load-bearing machinery files as an entry. A violation
  of a phrase a posture page changed inside the window files as an entry at
  first noting, whatever its shape: a changed phrase is a ruling, as a spec
  change is to derive. A rewording that changes nothing a phrase requires
  changes no phrase. Any other shape is an accepted-debt line in the plan
  commit body, and a family noted in three plan commit bodies files once,
  counted over every plan commit body. A shape a declared posture page rules
  is not debt is neither a debt line nor counted: the page is the consumer's
  statement of what its code may be, and a count over a shape it allows files
  work nothing asked for. The harness package's plan discipline reads the
  posture pages before its own bar, and where they speak, they rule. A fix that needs a design decision is an open question, and so
  is a defect no posture-page section covers, proposing the section that would
  have named it.


### The prompts and their discipline

Every prompt the package renders names
the engine's no-commit vocabulary from the engine's own declaration, never a
restated copy, so a rename in the engine cannot strand a prompt. The line
between data and template is authorship: every key carrying content the
package did not write — a cited spec section, a queue entry, a consumer's slot
text — is declared as data, so the engine runs no span that reads it and the
value reaches the agent byte for byte (`spec/prompt.md`, *The render
pipeline*): what a prompt quotes reaches the agent inert, whoever wrote it. A
key whose value is a span the package itself wrote and needs run, such as the
command that lists the queue, is template, not data.

Build's prompt states that a commit runs the repository's own hooks. Keeping
them from running, by `--no-verify`, a `core.hooksPath` override, or any other
spelling, is never a tick's to choose: a hook is the consumer's own check, the
engine cannot stop an agent from overriding git's config on its command line,
and no commit records afterward whether its hooks ran. Prose is the only rung
that holds it, so it is stated as the class, never as a list of spellings.

**A cap overrun is caught at the write, not at the commit.** By the time the
commit's schema gate reads an entry over a cap, the agent has already spent
its tick, and an agent counting characters by eye is not a check. So the
package arms a post-write check on the agent it constructs for every plan
slice. After a write under the pending queue, the queue's own decode runs and
its refusal reaches the agent in the same turn, while the tick can still fix
it. The package declares the check. The engine's agent adapter carries it
through the provider's hook surface, as it carries the budget hook, and where
the adapter has no place for a declared hook, that place is the engine
capability this ruling needs. The commit's gate stays. The hook is what keeps
the gate from firing on a finished tick, never a replacement for it.

Build's prompt bars a tick from changing the spec locus in the word *edit*,
never a broader one. The locus also holds what a tick is meant to read — the
section its `per` cites, a playbook's skill topics — and a bar on *touching*
the locus reads as a bar on opening them, which leaves a skill the prompt
names only as forbidden ground.


### The entry extension

The fields the package's discipline reads, with their caps and hints, are held
by the package's schema rather than by a roster here. A consumer may add fields; it may not remove the package's. A consumer's
field is the same object the package's are — the engine's entry extension, a
schema beside a hint — and the package renders its hint into the plan prompt
through the same renderer as its own, so a consumer's parser and the prompt
that fills it cannot drift either; a consumer never carries a prompt paragraph
for a field it declared.

An entry that adds or changes what code outside the modules it touches calls
states the interface it intends: what it adds or changes, what it hides from
its callers, and the alternative shape it rejected, with why. The field is
optional, and whether an entry needs it is plan's judgment, which no gate
re-decides; a field that is present carries all three parts, and the schema
refuses it otherwise. Build reads it from the entry it is handed, beside the
acceptance criterion.

Every entry states its **home**: the layer whose mechanism carries the work —
the engine, the package, or the consumer's own declaration, in the consumer's
vocabulary for its layers — as the cited ruling places it, in the ruling's
words. Derive reads the home off the ruling and never supplies one: a ruling
that names a behavior and no home is underspecified, and derive opens a
question naming the missing home instead of filing an entry
(`.claude/rules/spec-writing.md`, *A ruling says which layer holds it*). The
schema refuses an entry without one, and build's prompt renders it beside the
acceptance criterion. A gate judges an entry's shape and never where its code
landed, so a home left to build is filled by whatever placement every gate
passes — a vocabulary's own logic in the engine's generic path, green.

A field the schema comes to require enters in two ships, because the strict
read refuses a key the schema does not yet declare and build cannot write the
queue. The first accepts the field and is contract-touching: the backfill it
calls for is a write that a wave holding the earlier schema refuses on its
ledger rewrite, so the run stops at that ship and the next supervisor reads
the widened schema (`spec/loop.md`, *A run finishes on the contract it started
with*). Derive then writes the field onto every standing entry from that
entry's own ruling, or opens the question the ruling's silence calls for, and
files the second ship, which requires it, `blockedBy` each standing entry it
could not write — one claimed in flight — so the engine's promotion opens it
exactly when no entry lacks the field. Only the accepting ship needs the
stop: requiring narrows the schema, and a reader holding the earlier one still
parses a queue whose every entry carries the field.


### The judges

`tests[]` lines are proven green on the merged tree and red on
the base, where red means the base answered the line under its own test name
and failed it; `pins[]` lines green only; `laneTests[]` lines — each a declared
lane and a test title — are the cases only another host runs: skipped on the
build host, never failed, and reported **owed** to that lane, never green. The
lane is their proof: a red title files as the lane's finding, and a run on the
tip reporting it green closes it (*CI lanes as a findings source*). A merged suite red only in files the
span never touched is re-run at the base; failing there too, the judge
refuses with `base-red` rather than blaming the span (`spec/chain.md`, *What
a gate returns*). A base run that never collected the file carrying a line
answered nothing for it: the judge refuses with `base-uncollected`, names that
file on the line's verdict, and leaves the blame on the span, since the span
named a line its base could not run. A base run that collected the line's file and answered nothing
under the line's own name — a case it skipped, or one it reported nothing
about — proves the line no better: the judge refuses with `base-silent`,
carries that run's own reds under names no line carries, and leaves the blame
on the span. A line no passing test carried, over a run that reported no
failure, is refused `unnamed`, and the refusal says what the run reported —
no passing test carried the line — never that no test exists, which no
runner states. The judge speaks to the consumer's test runner through the
runner interface below and never assumes vitest. The judge accepts batches: over
one it runs the suite once on the merged tree and proves each entry's `tests[]` red
at that entry's own base, building one base tree per distinct base over the union
of the files those entries' lines name.


### The gates the discipline needs

The `per` gate (the cited file is in the
gated commit and the section is a heading in it), the records gate (one file
per record, titled, under the tick's own tag), the
clean-tree gate, the pending gate wired to the consumer's fence, and the
slice-state gate: each slice's state file moves only as that slice's own
invariants allow, read as a rule over the file at the base and at the
commit, and refused otherwise, because every such invariant fails the same
silent way — the next tick reads a file that looks like work done and
re-draws what was paid for, or never opens on what was skipped. One check
is the gate's own over every declared cursor: an ancestor of the tip and a
descendant of its pre-commit value. A pre-commit value the tip's history does
not hold, left by a history rewrite, has no forward to step from. There the
second leg gives way to a bound: the repaired value must be the merge-base of
the abandoned value and the tip, or an ancestor of it. That is the last commit
both histories share, so every commit past it is one the cursor never covered.
A repair to anything newer would skip spec changes no tick derived, and the
gate refuses it. The window that meets such a cursor refuses by name and names
that merge-base as the repair. A history with no merge-base admits no repair,
and the refusal says an operator must set the cursor. A gate that refused every
repair would leave a cursor no tick could fix, reverting every tick that slice
runs. The rest ride the table beside each
slice's accessors, which is the set, and this sentence names none of them:
a slice's invariant arrives at a table that exists, and a roster here would
be a second copy the next rule forgets to join. One
more over the merged tree, because it judges what two concurrent producers did
to one queue: the **claim check** the engine's pending gate carries, refusing
a commit that edits or removes an entry a build tick holds
(`spec/pending.md`, *Claims — an entry in flight is left alone*). It is
`afterMerge` because a pre-merge read passes over exactly the tree the
collision is not in. There is no duplicate gate: two producers filing one
finding is a shape every legitimate decomposition shares, so the drain folds
a duplicate rather than a gate refusing it (*The phases*).
And the **goal rank** gate: only a root `group` carries a goal rank, and only an
inbox commit adds or changes one, because the rank is the operator's statement
and a tick that set it would be pulling a lever.
The `per` gate and the goal rank gate judge the producers alone — the plan
slices, the only phases that write the queue. A build commit can neither strand
a cite nor set a rank, and its fence lets it repair neither, so refusing one
would revert delivered work over a queue defect the build never touched, and the
next build tick would meet the same wall. A cite stranded by an edit to the page
it names is the next plan tick's to repair.
And a **new blocker resolves**: a `blockedBy` tag a producer's commit adds must
name an entry the queue carries at that commit. A blocker that has shipped is
absent by design (`spec/pending.md`, *Pickability*), so an edge already standing
is never judged again — a restored or relocated queue stays runnable — and only
the producer writing an edge is told, at its own commit, that the tag names
nothing.
A gate that refuses against a set the package computes renders that set into
the prompt of every phase it judges, from the same computation the gate reads,
never named in prose: a refusal whose valid values its subject cannot read
reverts a tick for a fact nothing told it. The `per` gate's admitted set, the
spec locus joined with the sweep's posture pages, reaches every producer it
judges, and the sweep's prompt names the posture pages it must read.
The record byte cap is not the gate's: a note over the cap ships with its entry,
and the drain that reads it says so in the plan commit body — a shape rule on
a prose channel refuses the prose, never the code it rode in with.

No state of the queue needs a hand edit. A queue a gate refuses is plan's to
repair on its next tick, from the tree and the records; a refusal that leaves
the queue in a state only a hand edit clears is a defect in the gate, filed
against it, never a procedure a consumer learns.

Every gate the package ships decides its verdict from what can be checked
mechanically — the commit, the tree, a test run, the declaration — and never
from a model's judgment of the delivery. A judgment the package wants applied
to a delivery is applied to its input instead: the entry plan writes and the
standard the agent's project instructions carry. A gate cannot improve a
delivery whose input was wrong, and a verdict that changes from one run to the
next cannot be held to account.


### Records as one file each

The inbox and build-note conventions of
`.flume/PROTOCOL.md`, *Records: one file each*, drained by the inbox slice.
A question leaves the questions file by being answered: the record that
closes it carries the ruling and names what the ruling changed, and the
questions file never carries a ruling of its own — so nothing is lost when a
question is re-filed, because the answer lives in the commit that closed it
and in the page it changed, never in the question.

**Presence is state, location is kind, content is for the reader.** A slice
never derives a state from a word: not a status read out of a heading, not a
park read out of a commit's path list, not a kind read out of a note's
prose. The engine already keeps its facts this way — a marker in `awake/`,
the stop flag, the lock, the tip claim, a record per prior attempt under a
directory per keyspace — and the package's own artifacts take the same shape:
open questions are one file each under the plan's `questions/` directory,
present while open and deleted when answered, so any session may add one and
the drain closes one the way it drains a record; a build note that parks its
entry lives under `notes/parked/` and an observation beside it does not, so
the kind is the path and the records gate holds it. The queue is the same
shape — one entry per file (`spec/pending.md`, *The ledger is a directory —
one entry per file*) — and so is the plan state, one file per slice (*Plan
state as declared state*). What a slice needs to
know before it reads a file, it knows from where the file is.


### A tick puts work down

The entry is the goal and the judge's unit; the tick is not the bound. A
build agent that has landed a coherent, green segment of its entry and judges
the rest to be another tick's work commits what it has and writes a
**continuing note** at `notes/continuing/<TAG>.md` — what landed, what is
next, and where the next tick should look — the way a park writes one under
`notes/parked/`. Location is kind (*Records as one file each*): the `shipped`
predicate reads a commit carrying a note at that path as not shipped, so the
entry stays in the queue with its span on the trunk; the judge's named-lines
gate skips the commit as it skips a park, since the lines belong to the
completed entry and not to a segment of it; the per-entry refusal does not
hold the entry, and the handoff routes it back to build rather than to the
drain, since nothing about a continuation is plan's to reconcile. The next
tick on that entry is handed the note beside the prior-attempt record, and
the note leaves with the tick that completes the entry: its ship commit
removes the note with the entry's file.

A `work` entry with steps (`spec/pending.md`, *The queue is a forest*) is
told finished, never assumed finished. Every session on it names the steps it
finished in the record it writes — its continuing note when steps remain, its
note to plan when none do — and the `shipped` predicate ships exactly those;
the `work` entry ships with its last step. A commit on such an entry that
names no steps ships nothing, because shipping by default would delete steps
nobody did, and the records gate refuses a commit that names a tag the entry
does not carry, so a misspelled step fails loudly instead of shipping nothing
in silence.

Continuing is the agent's declaration, never an inference. A tick that runs
out of context, turns, or wall clock without writing one is a preempt, and
its uncommitted work dies with the worktree as it always has. What makes the
declaration reachable is the budget line the adapter hands the agent
mid-session (`spec/chain.md`, *The agent seam*): every phase's prompt names a threshold for each fact the line can carry
— a fraction of a declared window, an elapsed clock — and the act that
phase takes at it. The acts are the harness package's, held once in its
prompts; the rule they satisfy is that an act puts down what the tick
finished and leaves the rest on disk for the next tick, and that no act moves
a cursor or a stamp anywhere *Plan state as declared state* does not allow.
An agent reads the thresholds its line printed; a chain declares the window when it wants the
percentage arm live, and leaves it undeclared when the clock is the dial.

**Why:** a bound the planner chose is right by accident. Measured over the
scheduler's derivation, entries plan sized in ten minutes ran sixty to
seventy-six, and one revert over a single mis-declared line discarded the
longest of them whole. A span with a partial outcome loses at most a segment.
This is an experiment, and the verdict log is where it is judged: reverts and
parks per shipped entry, plan's share of agent time, and the median build
invocation, before and after.

### CI lanes as a findings source

A declared CI lane is a findings source beside the inbox. The inbox slice
reads the latest completed run of the declared workflow job for the tip's branch
through the forge's CLI, and the block states that invocation and its raw
answer — run id, the run's own commit, job conclusion — beside each lane's
verdict, so a divergence is self-evidencing; a newest run whose own commit is
an ancestor of the tip reads **red-standing** when it failed — its failing
titles stand as findings, since a failure on an ancestor holds until a later
run stops reporting it — but it closes nothing and never reads green; a run
whose commit is not an ancestor of the tip reads as `UNREAD`, naming both
commits, because a forge index that can answer stale must not be read as current in
either direction, and the run's commit is the forge's statement of which tree
it judged where an ordering of instants is a reconstruction of it — an amended
tip, a re-run of an older run, and a push made after the tip was committed all
pass an instant comparison over the wrong tree. It takes the failing test titles as findings
keyed by lane name and title, and files or re-files each the way it drains a
record: a title already heading a queue entry or an open question is not
re-filed, and a title a run on the tip itself reports green closes in the
plan commit body. A run is durable evidence on the forge, never a process's stdout, so the
slice decides from what the forge holds (`.claude/rules/engine-boundary.md`,
*Told, not inferred*). A lane the slice cannot read — no forge CLI on the host,
no completed run for the tip yet — renders as unread and says so, never as
green.

A lane makes the inbox slice live exactly when its latest completed run for
the tip's branch is the tip's own or an ancestor's and failed, that run is past the stamp the slice last wrote for
the lane, and — where the lane declares a title reader — its failing-title
set differs from the set the stamp carries. The reader is the consumer's: a
pattern or a function over the run's log, stating the grammar its runner
emits, since the package parses no prose it did not author; a lane that
declares none wakes once per failing run, which is the same rule over an
empty set, spelled rather than inherited. The stamp is the run and the titles
the reader gave it, so a red that persists unchanged
advances the stamp at the next tick that runs anyway and wakes nothing. The
slice stamps the run it woke on, drained or unread, as it
stamps a cursor. So a red lane wakes the slice once per run and never every
tick, a green run needs no drain, and a lane whose status the slice cannot
read makes it live for nothing — unread renders only when the slice is live
for another reason. The render names the lane that made the slice live, so
a tick woken by a run whose log it then cannot fetch says which lane woke it
and that the run went unread; that run is stamped like a drained one, and
its findings arrive from the next run that fails, because the lane runs on
every push and a failure that persists reports again. A stamp is never an
operator's to clear.


### Declared findings sources

A findings source is anything the loop must route or re-buy every tick, and
the declaration names each: the inbox directory, a CI lane (above), and the
friction channel (`spec/chain.md`, *`Chain.friction` — the declared friction
channel*). The inbox slice reads a declared friction directory as it reads
the inbox — one record per file, routed and then removed the way a record is
drained — so a consumer never carries a prompt paragraph for routing its own
notes; a paragraph every consumer would repeat is a surface the package owes
(`.claude/rules/engine-boundary.md`, *Surface, not prescription*).
A record dropped into the inbox counts once it is committed (*The phases*); the
friction channel, which the declaration keeps out of the tree, is read from
the shared disk it is written to.

A measurement a consumer takes every tick — a census of what the tree holds
against what its own records claim — is the consumer's to compute and the
package's to route, and it routes as records: written into the inbox
directory before the tick, drained by the drain the package already runs. It
never rides a prompt slot, which is text, and it never becomes a prompt
paragraph. The package declares no source that runs a consumer's command,
because a mechanism with no consumer is surface someone must excavate later
(`.claude/rules/engineering.md`, *An export earns its consumer*); a second
case for one is the evidence that rules it in.

### Plan state as declared state

The derive and sweep cursors, the continuation signal, and the per-lane
drained-run stamp — the run and the failing titles it reported — are fields
the package reads through its own accessor,
never a line regexed out of prose. **One file per writer**: each slice's state
lives in its own file under the plan's `state/` directory — the derive cursor in derive's, the sweep cursor, its rotation, and the
retired-claim cursor in sweep's, the drained runs in inbox's — so two slices stamping in one wave merge as disjoint files, and no
slice writes a cursor it does not own. The inbox drain therefore never
advances the derive cursor: a spec commit whose derivation a drained record
routed is still derive's to walk, and the tick that finds its sections already
queued judges them done in the commit body and moves the cursor — one cheap
tick, paid so that no cursor has two hands on it.

**A cursor moves only to the sha its window names, or stays where it stood.**
A slice's window walks the commits on the cursor's own line to the tip, folds
the commits a merge brought in from a side branch onto that merge, and names
the one sha the cursor may advance to. A tick writes that sha when it has
processed the whole rendered window. Otherwise it carries the cursor forward
unchanged, and the next tick, finding the entries already queued, judges those
sections done. A commit the window lists is never a cursor value by itself:
over a merge, the last commit a tick read is a side-branch commit that does
not descend from the cursor, and the slice-state gate refuses it as no step
forward. The window is the harness package's, and the prompts state this one
rule in one place. A choice among intermediate stops is not offered, because
the window's budget already sizes it to one tick, and a narrower stop would
reopen the choice that went wrong.

**A spec commit has one deriver.** The inbox drain files no entry whose work
is deriving a spec section changed past the derive cursor, because derive files
that entry itself, and in a wave the two run side by side without seeing each
other's output. Two producers deriving one ruling at once file under the same
tag, and the second merge conflicts and loses its whole tick, which the
folding rule (*The phases*) cannot prevent: it folds only what the drain can
already see on the tip. The drain tells that work apart from the derive
cursor in its own state file and git's history of the section, never from the
record's wording. It drains the record into its commit body, naming the
section as derive's. A point the record adds that the section does not rule is
a spec gap, and becomes a question rather than an entry. A gate holds it, not
the prompt alone: the harness package's plan gate refuses an inbox commit that
adds an entry whose `per` names a section whose text differs between the
derive cursor and the tick's base, read through the cite resolver as `per cites
resolve` reads it. A cursor the gate cannot read, absent because derive has
walked nothing yet or present and undecodable, leaves no section told apart,
so the gate refuses an added entry whose `per` names any path in the spec
locus, naming the cursor's failure as the reason; every other entry still
files. An entry the drain amends is not added, and stays the
drain's to fold. A record the refusal holds back stays in the inbox and drains
once derive's cursor has passed its section, which happens in the same window,
since that spec commit is what keeps derive live. Neither a lock
between slices nor a cursor handed across them: the first would make one
worker wait on another's turn, and the second would put two hands on a cursor.

Absence is read three ways,
on purpose: a
missing plan state renders as no state yet and a missing questions file as
none open, because both are the package's to bootstrap; a missing queue refuses
the render, because a slice re-deriving a queue it could not read would write
over work it never saw — adoption seeds the queue so that refusal is always a
defect.


### The default `handoff`

Reads the engine's reported pickable set and
no-commit facts, writes nothing, and wakes every slice whose window is live and build whenever anything
is pickable — all of them in one answer, since which of them run at once is
the budget's decision and not the handoff's. There are two exceptions. The
slice that just ran and committed nothing is not re-woken into the same wall.
And build is not woken while an inbox record stands on the tip, whichever
phase just ran, so the drain runs before any wave opens (*The phases*). The
handoff holds no state, so the first exclusion is one tick deep and the second
lasts exactly as long as the record stands. A wall that records a failure fact outlasting
it is the repeated-failure backstop's (`spec/loop.md`, *Repeated identical
failures — quarantine, then abort*); a slice that exits clean every tick
records none, since a clean exit is not a failure, and the run's budget is its
only bound, except that a drain exiting clean over a record it cannot route
leaves build withheld, which hibernates a run with no other live slice
(*The phases*).
It never hands build an entry whose latest prior attempt is a refusal a
producer resolves — a clean exit, a park, a merge the queue must answer —
while that record stands against the entry **as declared**: the record keys on
the entry's slug and declared hash, so a producer's rewrite is a new key and
its drop ends the record, and the refusal lifts on exactly the reconciliation
it waited for, never on a tip that happened to move. Read from the mode and
the key the engine reports on the record, never from a heuristic of the
package's own. If the pickable set cannot carry a per-entry refusal a chain
declares, that is a missing engine capability, and the harness is its first
declarer. That refusal is the package's floor beneath any consumer's declared
`handoff`: a declared handoff replaces the wake set above it and runs beneath
it, because re-dispatching an unreconciled entry is the same outcome whoever
schedules the phases. A consumer overrides the wake set by declaration, not by
copying it.

The stop flag after a contract-touching ship is not the handoff's. Build's ship
consult writes it as each span ships, keyed on the mark of anything the span
ships, the work entry or a step, so a refilling wave stops at the ship rather
than when it drains, and no consumer's declaration reaches it: a resident
supervisor absorbing a contract its children no longer share is the same
livelock whoever names the next phase. The consult runs on the candidate just
before trunk fast-forwards to it, so the flag can stand for a span that then
never lands: a fast-forward refused because trunk moved or the checkout holds
uncommitted work leaves the flag with nothing shipped and the entry queued.
That over-stop is the accepted direction, since nothing runs against a changed
contract, and the operator removes the flag and relaunches. A stop write that
fails reads as the consult declining the span: the span still fast-forwards,
the entry stays queued with a warning naming the failure, and the next build
tick finds the work already shipped.


### Committed-path discipline

Every mechanic the package wires addresses a path some commit holds: the
queue the `per` gate reads at a ref, the record a slice drains, the note a
build tick parks into and `shipped` reads back. The package therefore
requires the state root to resolve inside the repository, and refuses a
relocated root at chain load, naming it — the one engine configuration the
package narrows. The engine supports a root outside the working tree
(`spec/chain.md`, *The package a chain loads through*); a consumer relocating
its root runs the engine without this package's discipline, never a chain
whose every tick silently skips its own gates.

### The runtime ignore set

The ignore lines for the consumer's state root, derived from the engine's path
record plus the package's own per-run artifacts (its session captures) — a
consumer never hand-maintains a list against paths it does not own.

## What a consumer declares

One declaration module beside the consumer's state root — `declaration.ts`,
a TypeScript module, because some of its fields are values with behavior (the
runner, the resolver, a handoff override, a lane's title reader, and the
worktree base) — validated by the package's strict schema at chain
load; an unknown field or a missing required
one refuses the load naming the field and the valid set. The module's default
export is the declaration: that is what the package reads where it loads the
module itself, as the `rails` gate does, and a module with no default export
is refused there. The consumer's own `chain.ts` imports the value however it
likes, and the skeleton `flume-harness init` writes exports it under a name
as well, for that import.

**One declaration, one effort, one checkout.** A repository running a loop
declares once. A repository running several efforts at once gives each one a
checkout of its own, with its own declaration in it — the operator's act
(`git worktree add`), never a partition the package offers. A checkout is
already the unit everything else keys by: the tip a claim is taken on, the
install a `setup` provisions, the fence a build commits under. Splitting an
effort below it buys separate files while leaving execution serialized on
the shared tip, so what varies between efforts — the locus, the fence, the
gates, the agents, the setup — varies per checkout, where a fresh
declaration already resolves.

| Field | What it decides |
| --- | --- |
| `specLocus` | Where a `per` cite may point: a list of path globs. The `per` gate resolves against it and the sweep's posture pages. |
| `fence` | Build's `writablePaths`, and per plan slice the paths that slice may write beyond the package's own plan artifacts. Build's fence may name the declaration file itself, so build can edit what the declaration states under the schema the run already holds. A change to the schema that the consumer must adopt lands in two steps, never one commit: build ships the schema, the supervisor restarts on it, and the adoption lands after. The package's rails check parses a candidate's declaration with the running supervisor's schema, so a field and its same-commit use read as an unknown field. Reading the candidate's own schema instead would hand a build tick the schema its rails are judged by, which the rails exist to withhold. Build may change the environment the declaration states, never the rails it is judged by. A field is a rail when its value decides what a later tick is judged by: the fence, the gates, the agents a phase runs under, the runner the judge drives, the shell every declared command gate and the setup restore run under, and the resolver every `per` cite is checked through. The package refuses a build commit that changes a rail, and such a change is a human's to land. A field the schema adds is environment until this list names it. The package proves a declared shell carries its argument, not only that it resolves, so a shell that exits 0 whatever it is given is refused at load. |
| `channelPaths` | Build's `entryChannelPaths`. Optional. |
| `scopeWritesToEntry` | Off by default. The package documents both arguments and takes no side. |
| `runner` | A factory, `({ api, provision }) => Runner`, for the test runner the judge drives — see *The runner interface*. The package calls it at chain load with the chain's own `FlumeApi` and the declared `setup` as a provisioning function, so a runner constructs neither by hand. |
| `resolver` | A section resolver for `per` cites, replacing heading-text resolution — see *The cite resolver*. Optional. |
| `handoff` | A per-phase override of the default handoff — see *The default `handoff`*. Optional, per phase, so overriding build's routing never copies the slice ladder. |
| `gates` | Extra gates per phase and `when`, by registry name, inline shell, or script. A shell or script gate runs in the gate's own tree, under the declared `shell` (its own row), with the engine's gate facts in its environment, `FLUME_`-prefixed — the gated commit, the span's base, the trunk the span landed onto (`FLUME_LANDED_ON_SHA`, `afterMerge` only), the state root and its repo-relative offset, the touched paths — so a gate that measures trunk before and after this entry reads `FLUME_LANDED_ON_SHA` rather than deriving `HEAD^`, which a multi-commit span makes wrong, and a gate that needs what the tick saw reads `FLUME_BASE_SHA`. The package's discipline gates are always present and always first; its judge runs after the consumer's declared gates at the same `when`, so a seconds-long typecheck reports before a minutes-long suite. A shell or script gate carries one span's facts, so it declares no batch: a phase that hangs one at `afterMerge` merges one entry at a time whatever `supervisor.mergeBatch` says (`spec/worktrees.md`, *Batched merges*). A shell or script gate may declare a reader over what its command wrote — the same reader the script runner and a CI lane's title reader take, a function in the declaration — and what the reader returns is the gate's result: its verdict, the files it blames, whether it skipped, whether the failure is the span's. A gate that declares none reports its exit status alone, which is the same mechanism over no reader, not a second kind of gate. |
| `agents` | Model per phase, extra agent arguments, the model's context window in tokens (`contextWindow`, forwarded to the adapter's budget line — `spec/chain.md`, *The agent seam*), and whether the tick inherits the user's MCP servers (`inheritUserMcp`) or the user's own Claude Code settings, instructions and rules (`inheritUserSettings`), both off by default, and the plugins a tick may load out of those the repository enables (`plugins`, forwarded to `ClaudeCodeOptions.plugins`, none by default); absent means the package's default. |
| `maxEntryDepth` | The forest's depth cap (`spec/pending.md`, *The queue is a forest*), passed to the chain; absent, the engine's default of four. The package's prompt render and gates read the same value, so a declared depth reaches every side at once. |
| `supervisor` | The engine's supervisor policy, passed through whole — `maxParallel`, `mergeBatch`, `tickTimeoutMs`, `abortThreshold`, `quarantineScope`, `partitionIgnore`, `killGraceMs` — declared here so one file holds the environment and no knob is lost behind the factory. |
| `shell` | The shell every command line the declaration carries runs under — a shell gate's, a script gate's, `setup.restore` — `sh` by default. Chain load refuses a shell the host does not resolve, naming the site that would have run it, since a win32 host resolves `sh` from one launch shell and not another; a bad shell surfaces at load, never hours in as a worktree that would not provision. |
| `setup` | Directories to install and a restore command, run under the declared `shell` in every provisioned worktree, singleton and fanout alike. `serialize: true` runs the restore one worktree at a time across a fanout wave, for a restore whose shared cache is not safe to warm concurrently; the wave's other provisioning stays parallel. `serialize` is a property of the declared restore: a declaration naming no restore has nothing to serialize, parses, and holds nothing — the engine's own install is never what it covers. |
| `slices` | Which plan slices run; the sweep's domain and posture pages. |
| `slots` | Prompt slots the package renders into its prompts: an autonomy dial, domain context. Text only; a slot cannot add a directive the package's discipline already states. |
| `capabilities` | The capabilities this repository asserts, passed through whole to `Chain.capabilities`; an entry that requires one the declaration does not assert is unpickable, and `flume status` names it. Optional; absent asserts none. |
| `ci` | CI lanes the inbox slice reads as findings sources — each a workflow file, a job name, the lane name its findings carry, and optionally a title reader (a pattern or a function over the run's log) that gives the liveness rule its failing-title set — see *CI lanes as a findings source*. Optional. |
| `friction` | The friction directory, state-root-relative, passed through to `Chain.friction` and read by the inbox slice as a findings source — see *Declared findings sources*. Optional; absent disables the channel. |
| `worktreesBase` | Where this consumer's worktrees are planted: a function over the resolved roots answering an absolute directory, passed through whole to `Chain.worktreesBase` (`spec/worktrees.md`, *Placement — the worktree base*). The operator's `FLUME_WORKTREES_DIR` still outranks it. Optional; absent takes the engine's `<flumeDir>/worktrees` default. |

Nothing in the declaration names an engine artifact path, a verdict field, or a
prior-attempt mode. Those are the engine's to report and the package's to read.

## The runner interface

The judge does not know which test tool a consumer runs. A `runner` is a
declared value with three operations, each returning structured results rather
than exit codes the judge would have to interpret:

- **`run(names, cwd)`** — run the consumer's suite, as its runner declaration
  scopes it, and report, per line in `names`, whether one passing test whose
  full name contains it carried it and whether a skipped test names it; every
  failure the run met is reported beside them, a failing test whose name
  carries a line included, which is what the merged-tree regression run and
  the `base-red` re-run read (*The judges*). The skipped half is what a `laneTests[]` line is owed
  on (*The judges*): a runner whose tool cannot report skips reports `false`,
  and its consumer has no `laneTests[]`.
- **`runAtBase(names, files, baseSha, cwd)`** — lay the merged bytes of `files`
  over a detached checkout of `baseSha` and run the same names there; the judge
  refuses a `tests[]` line that passes here. The checkout is the engine's and is
  reclaimed at the gate boundary, so this operation runs only inside a gate
  invocation; nothing drives it from outside one.
- **`lanes`** — the runner's declared lanes, by name, and which one `run` and
  `runAtBase` execute. The running lane's coverage is the test tool's own answer
  for the declared scope, never a list declared beside it; a runner whose tool
  cannot answer reports none, and plan is told no coverage is known. The files
  it leaves out are rendered into plan's `tests[]` and `pins[]` hints, so plan
  is told at authorship which files no judge will reach — never refused for a
  prediction, since an entry's `files` is a prediction build is not held to.

What the suite is belongs to the consumer: its runner declaration states the
scope once, in the tool's own vocabulary, and the runner adds only what reading
a run needs — where the report is written — never an argument that widens or
narrows it. The one narrowing is the judge's own: a base run covers the files
its lines name, within that scope. The judges hold their discipline over
whatever suite that scope names (*The judges*).

A runner is declared as a factory over what a base checkout needs and cannot
reach from a static declaration: the engine's API — its lockfile-aware
installer and the state root's worktree base, so a run that dies mid-flight
leaves a directory the stale-worktree sweep reclaims — and the consumer's own
declared `setup`, reduced to a function that provisions a checkout the way a
build worktree is provisioned (the installer at the root when none is declared).
The factory receives both, `(ctx: { api, provision }) => Runner`; the package
ships a vitest runner factory that takes them from what it is given, so a
consumer whose install is not at the repo root judges its base the same way it
builds. It also ships a **script runner** factory for a consumer whose proof
is a validator rather than a test tool: a declared command the package runs
once per operation in the tree under judgment, the named lines as its
arguments, reading its report through a reader the declaration names. The
default reader takes one verdict line per name from stdout — the name,
whether a passing check carried it, and the file that did, or, for a check
that ran under the name and did not pass, that check's file and its failure,
which the reader reports as a failure of the run: a validator that saw a
named check fail has said so, and a judge told only that no passing check
carried the line would read a red check as a missing one. A failure the
validator met that answers no requested name takes a line of its own, its file
and its failure with no name, so a red outside the entry's lines reaches the
judge's `base-red` and `base-silent` rulings rather than reading as a green
run; a validator that
emits one document declares a reader over that document, a function in the
declaration since the runner is a value with behavior, so the consumer's
wrapper is the package's reader and never a script beside the script. Exit
status is not the verdict; the report is. The status bounds one case only: a
command that exits non-zero having stated nothing, no answer and no failure,
is refused naming both of its streams, since a report that says nothing
cannot overrule the status that says something went wrong. Every consumer outside the JS test ecosystem was
writing that same script, so it lives beside the vitest one and the runner
row prices honestly. A consumer with cargo, dotnet, or a script declares its own against the
same three operations.

## The cite resolver

`per` is `{ path, section }`. The package resolves it against `specLocus` and
the sweep's declared posture pages, since the sweep files a finding against the
posture-page section it violates: the path must match a glob of either and be
present in the gated commit; the section
must head exactly one section in that file at that commit — a text the file
heads twice, sibling or nested, is refused naming both lines, since a cite that
names two sections names neither. A consumer whose spec is typed
(a temper `contract-spec` kind, for example) may declare a resolver that
resolves a section by key rather than by heading text; the gate's verdict shape
is the same either way.

## Adoption and upgrade

`flume-harness init` — a verb on the bin the package ships beside the engine's
`flume`, so the engine's verb set stays closed and never imports the harness —
writes the declaration
skeleton, a `chain.ts` that applies the factory to it (the engine refuses a
load without one), a `package.json` in the state root declaring
`"type": "module"` — the package is ESM-only (`spec/chain.md`), and the chain
loads as ESM whatever the consumer's own manifest says, on every node the
engine supports — the state root with an empty queue in it (nothing else
creates one before the first build wave, and a plan slice refuses over an
absent queue), the ignore set, and `PROTOCOL.md`, and adds the package as the
consumer's dependency. The install smoke runs this verb over the manifest
`npm init` produces and loads the chain it wrote. `init --help` answers with
usage and exits 0 before anything is written. A consumer never copies a
prompt, a slice, or a judge from another consumer; what it wants to change it
declares.

`flume-harness check` reads the declaration against the tree at the tip and
reports every declared glob list that drew nothing: the spec locus, the
sweep's domain and posture pages, and the fence. It refuses nothing and wakes
nothing. A glob matching no tracked path is a fact about the tree, not a
malformed declaration, since a consumer may declare one over paths still to
come. A plan window names such a glob whenever it renders, but a slice whose
every glob is dead never wakes, so no window reports it. That is the one
silent case, the harness package's to report and the operator's to run
`check` for. The wake stays silent because a slice woken on a dead glob would
have nothing to route, and *The phases* refuses a tick that runs and files
nothing; the liveness checks say so where they decide.

A page the package puts in front of a consumer inside the consumer's own
tree or terminal — the `PROTOCOL.md` init writes, a prompt, a `--help`
literal — cites only what the install carries: `docs/`, the README, a
`--help` page. Its reader stands in a repository that holds no spec corpus,
so it resolves its page names against the file set the package ships rather
than the tree it was written in. A `docs/` page and the README are read where
the package's own repository resolves them — a checkout, the forge, the
registry page that links back to it — so their citations into the spec
corpus stand, and the pin over them keeps reading this tree.
It names a page the consumer owns but never a section in one, because the
consumer edits its copy after init and any section name is a guess.

Upgrading is one version bump plus the release's migration note. A
consumer whose state root carries no `package.json` adds the one init writes
— `"type": "module"`, beside `chain.ts` — or its chain stops loading on node
22.23 and later (`.claude/rules/platform-facts.md`); the migration note says
so ahead of any other step, since it is the one that costs a working chain.
A harness
breaking change lands under the same `### Breaking` heading as an engine one
(`spec/cli.md`, *Versioning policy*), and a
breaking change to the declaration schema is refused at load with the field
named, never read as a silent default.

## Where it lives

The package's source is `harness/` at this repository's root, beside `src/`,
and ships as the `./harness` subpath export of `@dtmd/flume` — one npm
package, one version, one `exports` map, so the engine minor and the harness
that absorbs it cannot drift apart and the existing install acceptance covers
both. `harness/` imports `src/`; `src/` never imports `harness/`, and the
second-implementation test (`.claude/rules/engine-boundary.md`) governs `src/`
alone. Its tests live under `tests/` in the same suite, and it is inside the
posture sweep's domain. The package's prompts are markdown files under
`harness/prompts/`, copied beside the emitted `dist/harness/` at build and
covered by the package's `files` allowlist; each phase the package constructs
names its prompt by the absolute path resolved from the package's own location.

The three layers and their two borders — what each owns, how the layer
outside extends it, the test that places a thing, and which way a finding
travels — are stated once for a consumer's reading in `docs/LAYERS.md`; this
page and `.claude/rules/engine-boundary.md` are its sources, and it restates
neither, it points.

## What this repo is

This repo's own `.flume/` is the package's reference consumer: `chain.ts` is the
harness factory applied to `.flume/declaration.ts`, and nothing else. A
prompt, a judge, or a gate this repo wants lives in `harness/`, where every
consumer gets it, never in `.flume/` alone — a chain-side block that only this
repo carries is the same drift the package exists to end (CLAUDE.md, *Source
of truth*).
