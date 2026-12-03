<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# An export earns its consumer

An entry in `src/index.ts`, or any widened visibility, needs a caller outside its own module (a test counts) **or** its place in the package's public surface as declared API.

Public surface with no consumer is residue: an export born as scaffolding
outlives its scaffold and becomes API someone must excavate later.

**Tell:** an `src/` or `harness/` export nothing outside its module reaches.

**Held by:** `exportConsumers.test.ts` over the `exports` map; LSP references beyond it.

- Over the package's exports the verdict is mechanical: the suite resolves
  every `src/` and `harness/` export against the `exports` map and
  cross-module references through the TypeScript program, and an unearned
  export reds the default lane. Reachability reads type positions only — a
  helper a public method calls is not public surface for having been called.

- Beyond that pin, an absence verdict never rests on a bare text search.
  Confirm a dead-symbol finding with a search that resolves symbols — LSP
  references (`code-navigation.md`), a host prerequisite
  (`platform-facts.md`, *nvm scopes global packages to one node version*) —
  never a plain no-hits. A host without the instrument leaves the verdict
  unmade, never approximated by grep.
