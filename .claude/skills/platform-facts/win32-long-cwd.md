<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# win32 refuses to spawn a process whose working directory exceeds MAX_PATH

Beside the ~260-character limit `toNamespacedPath` clears and the `git
worktree add` ceiling it cannot, a third: `CreateProcess` refuses a `cwd`
longer than MAX_PATH, and Node reports it as `spawn <bin> ENOENT` — the
binary looks missing when the directory is what was refused. No flume-built
path is involved, so the `\\?\` prefix cannot reach it; the OS resolves the
working directory itself. A fixture proving a long-path behavior therefore
puts its depth on the *subject* path — a long job name, a deep config dir, a
deep queue path — and never on a directory git or any process is spawned in,
or asked to create a worktree under.

**Source:** unverified — no document, probe or version recorded.
