<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Narration is the ladder's bottom rung

Every check lives at the most deterministic layer that can express it — a **type**, then a **test or pin**, then a **gate**, and only at the bottom, **prose** (a doc comment, a rule, a prompt paragraph, a PROTOCOL line).

A defence that lives only in prose is one forgetful tick from
being no defence at all; leaving it there when a rung above is available is
a choice to keep it fragile.

**Tell:** prose asserting what a type, pin or gate already holds; a directive restated in a prompt and a rule; an expiry with no actor named to retire it.

**Held by:** the 3 standards beneath it; the sweep's read for the rest.

- Prose is where intent lives **while nothing mechanical can hold it yet**.
  It is a queue for the ladder, never an archive beside it.

- When a property gains its type, pin, or gate, the prose that hand-held it
  **shrinks to a pointer in the promoting commit**. Prose asserting a property
  a test now pins is residue fileable against this section.

- A directive repeated in a prompt *and* a rule is drift: the rule is the
  home, the prompt points at it.

- **A shrink is not complete until the facts the removed prose was covering
  for are re-homed.** A doc comment shrunk to a pointer may have been the only
  citation a sibling site in the same file was leaning on; the promoting
  commit moves that cite to the site that decides on the fact, or the shrink
  has orphaned a claim while looking like tidying.

- **Narration that anticipates its own obsolescence names both the trigger
  and the actor that retires it.** "Unpin when X", "revisit after Y", "for
  the v0.N line" — each is a decision carrying an expiry predicate. A
  checkable predicate belongs a rung up: a pin, a gate, or a named sweep
  lens. An uncheckable one names, in the prose itself, who retires it and in
  which commit. An unowned trigger is how a scoped decision outlives its
  scope silently, in a form that still reads as current.

- **Prefer the condition to the era.** Prose scoped to a window that closes
  ("for the current line", "until the migration") goes stale the moment the
  window does, and nothing re-reads it. State the condition that would
  change the decision, so a sweep can evaluate it.

- **A count is a meaning, never a token.** A comment or page that counts
  or names the target of a set the program holds — "every caller but one",
  "the two notes" — stays on the bottom rung by construction: no suite arm
  resolves it, and no sweep files the family. A stale count is corrected in
  the commit that notices it, and a note about one cites this bullet.

- **The ladder governs the engine's behavior, and stops there.** Prose about
  the harness itself — a rule page, PROTOCOL, a prompt, `spec/` — is held by
  its authors and is never promoted into the suite. A check on how the
  harness's own prose is written is harness governance, which this page does
  not administer; a suite that reads prose against prose is that governance
  wearing engine discipline, and every section here becomes a generator
  against it. Three carve-outs, each reading prose against the program rather
  than against prose. A doc comment reachable from the `exports` map's
  `.d.ts` is the hover text a chain author reads, so it is engine surface and
  may be pinned for what it says. A page under `docs/` or the README that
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
  in `src/`, `harness/`, or `tests/`, where the program reaches, and a
  backticked identifier on a page that states what a shipped interface does
  — the authoring page, the CLI page, the README — resolved against the
  package's exports, while a migration guide or a survey names retired
  surface on purpose and is out by construction; a `*.md`
  page name, with or without backticks, in any tree the sweep domain names,
  since a filename resolves on disk and is never a sentence; the `#fragment`
  a markdown link carries into such a page, which resolves against that
  page's own headings the way a `per` cite already does; the section half of a `` (`page.md`, *Section*) `` or
  `` (`page.md`, "Section") `` pair, italicized or quoted, with or without
  the parenthetical and the comma so long as the emphasized half sits
  adjacent to the page name, resolved against that page's headings, bolded bullet leads, and a bolded lead opening a
  blockquote line, exact after backtick normalization — no prefix arm, so
  an abbreviation is a rewrite, not a match; and a `§ N` cross-reference on
  a `docs/` page, resolved against that page's own numbered headings where
  it has any and left as prose where it has none. A pin may resolve each against the declarations those trees
  hold and the working tree, so a deleted symbol, a renamed page, or a
  renumbered section cannot leave its citations standing. A class this predicate admits and the suite does not yet resolve becomes a
  plan entry when a drift in that class has been measured on the tree, and
  the arm ships with the respelling it found; a class with no measured drift
  stays unresolved, because precision is not itself a finding and every arm
  is a generator of the next.
  An identifier the citation pairs with a path, `` `name` (`src/file.ts`) ``,
  resolves in that file — an all-caps name included; the capitals fence is
  for a span standing alone in prose, and a pair has already claimed a
  declaration at a home: where a declaration lives is the token's fact, not
  its meaning, and a split that moves the job moves the pair or is caught.
  A path named on its own is context, and no pair is read into it; nor is a
  pair whose path is a `*.md` page — no declaration lives in a page, so the
  identifier resolves repo-wide and the page against disk.
  A test's title carries the page-name arm alone: a title is a string
  literal, and a literal is itself a resolution arm, so an identifier in a
  title would resolve itself; only the `*.md` name, read against the working
  tree, can bite there. Prose the package never ships, read for what it says,
  stays with its authors.

## A comment's citation resolves

A citation a comment in `src/`, `harness/` or `tests/` makes — a backticked identifier, a repo-relative path, a page name — names something that exists.

**Tell:** `commentCitations.test.ts` fails, naming the citation and its site.

**Held by:** the `commentCitations.test.ts` pin.

## A shipped doc comment says what the engine holds

A doc comment the package's declarations ship names no one chain's vocabulary, restates no default the program holds, and names only surface the package has.

**Tell:** `docComments.test.ts` fails, naming the doc comment and what it carries.

**Held by:** the `docComments.test.ts` pin.

## A page's citation resolves

A link's `#fragment`, a `§ N` on a `docs/` page, and a section cite or backticked identifier on an interface page resolve against the page or surface they name.

**Tell:** `pageAnchors.test.ts` fails, naming the citation and its site.

**Held by:** the `pageAnchors.test.ts` pin.
