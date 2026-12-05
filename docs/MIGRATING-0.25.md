# Migrating to 0.25.0

**This note covers `0.24.x` → `0.25.0`.** The previous note in the series is
[`MIGRATING-0.23.md`](MIGRATING-0.23.md), which walks `0.22.x` → `0.23.0`. If
your pin is below `0.23.0`, work that note first.

`0.24` shipped no breaks, so no note of its own covers it: read its section in
[`CHANGELOG.md`](../CHANGELOG.md) for what it added, then come back here.

Eight breaks. Two are at the runner surface (sections 1–2) and reach a chain
that declares its own `Runner` or `ScriptReader`. Three are in the harness
package's declaration and queue (sections 3–5). The last three change what a
default tick does at runtime (sections 6–8).

**Upgrade from a stopped loop.** Run `flume stop`, let the in-flight tick
finish, upgrade, add `home` to your standing queue entries (section 5), then
run `flume check` before you remove the stop flag.

## 1. A script reader returns `ScriptVerdicts`

A declared `ScriptReader` now hands back per-name answers beside the run's
failures; `ok`, `passed` and `failed` are composed by the runner. A reader of
your own returns the new shape. A failed named check reports as a run failure.

## 2. `TestFailure.collected` is required

Every failure a runner reports says whether its file reached its cases, and
the judge partitions a base run on it. Set it in your own `Runner` or
`ScriptReader`. A tool that cannot tell a collection error from a nameless red
says `true`.

## 3. Harness gates that judged an empty set return `verdict`, not `skipped`

The `per`, goal-rank, new-blocker, one-deriver and judge gates used to return
green with `skipped` set when the queue was drained, declared no blocker, or
the commit added no entry. They now return green with
`verdict: "judged-set-empty"` (`JUDGED_SET_EMPTY`) and no `skipped`, which
stays for a gate whose subject really was absent. If a retry or wake policy
of yours keyed on those `skipped` reasons, read `verdict` instead.

## 4. `runner`, `shell` and `resolver` are rails

They join `fence`, `gates` and `agents`: a build commit that changes any of
them in your declaration is refused by the `rails` gate, so land those changes
by hand. A declared `shell` must also prove it runs the line it is given — it
has to echo back a token passed through `-c` — so a name that exits 0 for any
argv is refused at chain load.

## 5. Every harness queue entry carries `home`

`home` names the layer whose mechanism does the work. It is required, and an
entry without it is refused at parse, so the pending gate refuses every tick's
ledger until each standing entry has one. Add it before the first run.

## 6. A tick loads only the plugins its chain names

`ClaudeCodeOptions.plugins` is an allowlist of plugin ids
(`<name>@<marketplace>`), empty by default: every plugin
`.claude/settings.json` enables that the list leaves out is disabled for the
invocation. If your ticks rely on one (a language server, say), name it in
`agents.<phase>.plugins` in the harness declaration, or `plugins` on the
adapter. A settings file that is present but unreadable, or whose
`enabledPlugins` is not a map of booleans, fails the invocation naming the
path.

## 7. `gateTimeoutMs` bounds the whole gate

Every child the engine runs for one gate arms the same deadline, and the gate
loses at the first one to fire. A gate that runs several children in sequence
and fit the deadline per child may now time out: size the deadline for the
whole gate.

## 8. On Windows, a default tick cannot run through an npm `.cmd` shim

The default invocation passes an inline `--settings` JSON word, which the
shell fallback a `.cmd` shim needs refuses, loudly and naming the remedy.
Install the native `claude.exe`, or set `inheritUserSettings: true` on an
agent that declares no `budget` and whose repository enables no plugin its
`plugins` list leaves out.
