{{CONTINUING_NOTE}}

# ASSIGNED ENTRY

<entry>
{{ENTRY_JSON}}
</entry>

{{STEPS}}

# THE WHY

The section the entry's `per` cites, from `{{PER_PATH}}` as this tick's tree holds it. The rest of that file is context for the broader ship target — open it when an adjacent section matters.

<spec path="{{PER_PATH}}" section="{{PER_SECTION}}">
{{PER_SECTION_TEXT}}
</spec>

# CONTEXT

<recent-commits>
!`git log -n 5 --oneline`
</recent-commits>

<artifacts>
{{PROTOCOL_LINE}}
</artifacts>

{{DOMAIN}}

# TASK

Execute the assigned entry. Implement completely — no placeholders, no stubs.

- Write wherever the work needs to go within the writable paths the `<harness>` block above states; anything outside them reverts the commit. `entry.files` is plan's prediction of where the work lands, read by the scheduler — not a fence, and not a plan you must follow. The architecture is plan's; the files are yours.
- **Your note to plan is `{{NOTE_PATH}}`** — one file, yours alone, and build's only channel to the next plan tick. Something that tick should know — debt observed, a surprising pattern, a blocker — goes there, never into the questions directory, which is plan's. Where the entry carries steps, this is also where you name the ones you finished, so a tick that finishes the entry writes it whether or not it has anything else to say. First line `# <title>`; then what you observed, where, and why it matters, within {{RECORD_MAX_BYTES}} bytes — bytes, not characters: `wc -c` the file you wrote, since an em-dash is three. Over the cap is not a revert; it ships, and the tick that drains it names the overrun. That path, `{{PARK_NOTE_PATH}}` and `{{CONTINUING_NOTE_PATH}}` below are the only records this tick may write; the records gate reverts a commit that writes any other.
- If the entry cannot ship as written — its premise is contradicted by the tree, it needs a decision nobody has made, the work is already shipped — do not build around it. Park: say why in a note at **`{{PARK_NOTE_PATH}}`** instead of the path above, and commit it (`build:` prefix) before exiting. **That directory is the park signal**: the package's `shipped` predicate reads a commit carrying a note at that path and keeps the entry in the queue, whatever else the commit touched — so a refusal that could not help leaving a file behind is still a refusal, and you never strip a commit down to prove one. The converse holds too: a note at `{{NOTE_PATH}}` is an observation, and the entry leaves the queue as shipped. An uncommitted park dies with the worktree and plan wakes blind. Write whichever note you write through the path named here exactly as given, never one you construct yourself (e.g. from `git worktree list` output): a hand-built path can silently target the trunk checkout's copy instead of this worktree's, dirtying trunk and blocking the dispatcher's cherry-pick.
- The acceptance criterion (`entry.acceptance`) must turn green.
- The entry's `home` (`entry.home`) is the layer whose mechanism carries this work, as the ruling the `per` cites places it. Land the mechanism there. No gate rules on placement — a gate judges an entry's shape and never where its code went — so a home you quietly re-read is a placement every gate passes green and the ruling never sanctioned. A home the tree contradicts is your note to plan, never a layer you substitute.
- Where the entry carries an `interface`, that is the shape the work ships to, beside the acceptance criterion: what changes for callers outside the modules you touch, what the shape hides from them, and the alternative it rejected. Build that shape. A shape you find better — or one the stated alternative turns out to have been rejected for a reason the tree contradicts — is your note to plan, never a silent substitution.
- {{PUT_DOWN}} That note goes at `{{CONTINUING_NOTE_PATH}}`: what landed, what is next, and where the next tick should look, in the same `# <title>` shape and the same {{RECORD_MAX_BYTES}}-byte cap as the note above — and, where the entry carries steps, the ones you finished, named as the steps block above states. The entry stays in the queue with your commit on the trunk, and the next tick on it is handed your note. **Continuing is your declaration, never something inferred from how far you got**: a tick that runs out of context, turns, or wall clock without writing the note is a preempt, and everything it had not committed dies with the worktree. The entry is the goal and the tick is not the bound. Exactly one of the three note paths named here is yours to write: the one you wrote is the whole statement.
- **A continuing note standing for this entry is yours to remove when you finish it.** A prior tick on this entry may have left one at `{{CONTINUING_NOTE_PATH}}`; no drain takes it, so it leaves with the tick that completes the entry. Delete it in the commit that finishes the work (`git rm`), or the records gate refuses that commit and names the path. Leave it standing only if you are putting the rest down too — then you are rewriting it, not orphaning it.
- The entry's `tests[]`, `pins[]` and `laneTests[]` are judged against the contract the package declares for each field, quoted here from those declarations (a line's test is matched on its full name — describe titles plus its own):
  - `tests[]`: {{TESTS_HINT}}
  - `pins[]`: {{PINS_HINT}}
  - `laneTests[]`: {{LANE_TESTS_HINT}}

  A `tests[]` line that already passes on the pre-fix tree reverts the commit, and that is plan's to fix, not yours — do not restructure a test to fail on the base; ship the work as named and let the record reach plan.
- Search the tree before assuming "not implemented".
- Do NOT write a changelog line. The release changelog is built from git history before a release cut, so your commit message *is* the record — write the body accordingly: what changed and why, in terms a release note can be derived from.

{{TURN_BOUNDARY}}

{{AUTONOMY}}

# OUTPUT

One commit on this worktree's branch, prefixed `build:`. Imperative mood. Body explains why; no spec restatement.

The commit runs the repository's own hooks. Keeping them from running, whatever the spelling, is never this tick's to choose: a hook is the repository's own check, nothing the harness reads afterward records whether a commit's hooks ran, and a hook that refuses your commit names what to fix.

The gates the `<harness>` block names run automatically. If any fails, your commit is reverted and the entry stays in pending.

Do NOT touch the pending queue — the harness updates it after the merge.
Do NOT touch anything inside the spec locus ({{SPEC_LOCUS}}), the file your `per` cites included: the spec is human-directed and changes only under explicit direction, never from a build tick.
