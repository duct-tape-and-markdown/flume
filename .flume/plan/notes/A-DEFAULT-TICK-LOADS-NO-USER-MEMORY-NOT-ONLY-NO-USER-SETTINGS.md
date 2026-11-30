# The leak was the ancestor walk, and the fix costs win32 its shim fallback

**Why the flag was never enough.** Probed, Claude Code 2.1.332 on linux:
`--setting-sources project` does drop the *User*-type load of
`~/.claude/CLAUDE.md` — a cwd outside the home tree loads none of it. The same
file arrives a second way: the binary walks every ancestor directory of the
invocation's cwd and loads `<dir>/.claude/CLAUDE.md` and
`<dir>/.claude/rules/*.md` as **Project** memory, labelled in the transcript
"project instructions, checked into the codebase". So the leak is not
user-settings-shaped at all: it fires for every worktree under the operator's
home. `claudeMdExcludes` closes both arms — it filters the User, Project and
Local types alike.

`~/.claude/rules/` does not exist on this host, so the rules half was probed
against an equivalent ancestor tree in `/tmp` (`<root>/.claude/rules/r.md`,
cwd `<root>/proj`): loaded without the exclusion, dropped with it, the
descendant's own CLAUDE.md intact both times.

**Build's call, open to reopen.** The exclusions ride as inline JSON on every
default argv, so `wordShimRetryWouldRewrite` (`src/spawnShim.ts`) now refuses
the win32 shell fallback for a *default* agent and not only for one declaring
a budget — on win32 a `claude` that is a `.cmd` shim cannot run a tick at all.
Kept loud (the refusal names the word and the remedy) rather than traded for a
settings file under the temp dir: that restores the fallback only where the
temp path carries no space, and leaves an on-disk artifact a killed tick can
orphan. A human may want the file form anyway.

**Spec divergence for the human.** `spec/chain.md`, *Per-phase agent
assignment* names the two flags and says only that "a settings file the
adapter passes itself applies either way". It does not say the default arm
passes one, nor that it carries memory exclusions, nor why the source
selection alone is insufficient. The section now understates `src/`.
