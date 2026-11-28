# What source does a win32-only platform fact carry, and who closes the standing backlog?

`.claude/rules/collaboration.md`, *External facts are cited or probed, never
remembered* now binds every actor: a claim about a tool's real behavior
"carries its source at the point of claim: a doc URL, an issue, or a probe on
this host naming the version." The page the section names by name is
`platform-facts.md`, and the bar lands on it in the present tense.

**Measured against the page this tick.** Of its 38 sections, 21 carry a source
(a URL, an issue, or a measurement naming the tool's version). Seventeen carry
none, and one of those — *This tree has no prettier config* — is a claim about
this tree a reader checks on disk. The other sixteen:

- *Un-probable on this linux host, win32 behavior:* `git worktree add` refuses
  long paths on win32; Windows MAX_PATH (~260 chars) breaks fs calls; win32
  spawns no shebang script; `tmpdir()` can return an 8.3 short path; win32
  reports a path through a non-directory as not found; win32 refuses to spawn
  a process whose working directory exceeds MAX_PATH.
- *Documented or probable here, cited neither way:* Node caps a captured child
  stream at 1 MiB; `realpathSync` keeps the `\\?\` prefix; Filesystem
  `NAME_MAX` is 255; Exit codes come from `sysexits.h`; nvm scopes global
  packages; TypeScript abandons a module lookup; Git pathspecs over-match; A
  headless `claude -p` inherits the user's MCP servers; A package-manager shim
  carries the manager's state; A reaped pid returns to the allocation pool.

Two halves, and only the first is genuinely underdetermined.

**The fork.** A win32-only behavior admits none of the three source forms the
section lists: no probe on *this* host can reach it, and several are not
documented upstream in the shape the page states them. The page already uses a
fourth form once — *`chmod` denies nothing on win32* says "measured on the
windows lane with the mechanism unread" — which the section's list does not
admit. Nothing in the corpus ranks these readings:

1. **The declared lane is a host, and naming it is a probe.** The fact cites
   the lane plus the run whose failing titles stated it. The windows lane is
   already a declared findings source carrying run identity (`spec/harness.md`,
   *CI lanes as a findings source*), so the evidence is durable and
   re-checkable by anyone with the run.
2. **The lane is not a probe.** Such a fact is surfaced as unverified at the
   point of claim, naming the lane that would verify it, until a win32 host is
   declared.
3. **The section binds facts encoded from now on.** Cost: the page's present
   tense says otherwise, and the standing half is exactly where a wrong fact
   has already bitten (the pnpm shim fact that prompted the section).

**Recommendation: 1, plus one pass over the second list.** A lane run is
stronger evidence than a local probe, not weaker — it is reproducible by a
third party, where a probe on this host is reproducible by this host. Spelling
it as lane-plus-run keeps `platform-facts.md`'s own posture ("cite the source")
without inventing a form the repo does not already use. The second list is not
a question: each section is documented upstream or probable here, and sourcing
them is a human pass on a human surface — plan and build both fence out of
`.claude/rules/**`.

**Why it will not be found again.** `platform-facts.md` is in no sweep domain
and is not a declared posture page (`.flume/declaration.ts`), so no tick
re-reads it for this. The backlog closes in one directed pass or not at all.

Source: plan-derive of `554dc9a1` (`chore(rules): external facts are cited or
probed, for ticks too`).
