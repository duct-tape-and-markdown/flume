<!-- temper: managed projection — a direct edit here is drift; edit the owning .temper/ module or document and re-run temper emit, never this generated file. -->

# Comments

The reader is the next agent, very likely a fresh `claude -p` tick with no
memory. Test every line: would that agent make a mistake without it? Yes,
keep it. No, cut it. Expiry predicates, counts and citation tokens are the
rule's (`engineering.md`, *Narration is the ladder's bottom rung*).

- **Keep** what the code cannot show: an invariant the types cannot express;
  a rule set by another system (git, pnpm, Node, the Claude CLI; a
  platform fact's home is `platform-facts.md`); a workaround with its
  removal trigger; a deliberate trade-off, in one line.

- **Cut** restatement of the code; change history; an `Extracted from
  <file>` note; divider banners (a section label stays, as a plain label);
  `@param` / `@returns` lines that only repeat the TypeScript type. Git holds
  the story.

- **Keep a date or version that belongs to another system's contract**
  (a minimum git version, a Node API landing); cut one that narrates history.

- **Never touch a directive comment**: `@ts-*`, `/// <reference …>`,
  `eslint` / `prettier-ignore`, `c8` / `istanbul` hints, a `#!` line.

When **trimming** existing comments:

- Delete whole sentences; never reword or shorten a sentence that stays. A
  sentence that fuses history with a constraint stays whole.
- A comment stays on the code it sat on.
- Words are removed, never added.
- A constraint a type or test could enforce is handed back as a finding
  (quoted, with the rung it belongs on), never converted inside a comment-only
  trim.
- Unsure? Keep it.

Writing new code: one line of why, never a paragraph of what.
