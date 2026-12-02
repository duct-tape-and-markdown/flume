# Seventeen platform facts carry no recorded source (interactive session, typed-harness adoption)

Typing the platform facts as temper `fact` nodes made each one name its source. Seventeen have no document or probe on record, so their `source` reads `UNVERIFIED`. That breaks the bar in `collaboration.md`, *External facts are cited or probed, never remembered*: a fact that can't be cited is probed before it's encoded, or surfaced as unverified. They're surfaced now. Each still needs a cite, or a probe that names its version and host (a win32 one on the windows lane).

Facts (topic names under `.claude/skills/platform-facts/`):
- win32: worktree-add-long-paths, win32-max-path, win32-long-cwd, win32-non-directory-path, win32-shebang, tmpdir-short-path, reaped-pid-reuse; and the `chmod` claim in win32-chmod
- node: captured-stream-cap, realpath-namespace-prefix
- git: git-pathspecs
- toolchain: nvm-global-packages, package-manager-shim-state, ts-denied-lookup, no-prettier-config (prettier's defaults)
- host: name-max, sysexits
- agent binary: claude-p-mcp-servers

A fact's source is edited in `.temper/playbooks/platform-facts.ts`, then re-emitted.
