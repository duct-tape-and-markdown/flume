# What holds the one-deriver rule when the derive cursor is unread?

`spec/harness.md`, *A spec commit has one deriver*, rules that a gate holds the
rule and not the prompt alone: "the harness package's plan gate refuses an
inbox commit that adds an entry whose `per` names a section whose text differs
between the derive cursor and the tick's base."

That sentence names one refusal condition, and it needs a cursor. The spec
says nothing about the tick that has none.

## What the tree does today

The drain is handed the cursor as a prompt block, which spells three readings
(`harness/inboxWindow.ts:226–244`): the sha, "no `derivedThrough` yet", and a
read that failed.

The prompt rules the last two (`harness/prompts/plan-inbox.md:73`, closing
sentence):

> A block naming no cursor at all — derive has walked nothing yet, or the read
> failed — is a tick that knows no section's derivation state: file no entry
> deriving a spec section this tick, and say in the body that the cursor was
> unread.

The gate does not. `oneDeriverGate` reads the cursor out of derive's own state
file at the gated commit (`deriveCursorAt`), and all three failures — no file,
bytes that do not decode, an artifact that is not that slice's shape — come
back as a value rather than a throw. On any of them the gate returns
`ok: true` with a `skipped` reason (`harness/gates.ts:1068–1073`):

```
message: `${states}, none of them judged: ${cursor.why}`,
skipped: `the derive cursor could not be read: ${cursor.why}`,
```

So in exactly the window where the drain has least information, a commit that
files every spec-locus entry it likes is judged green, and the incident the
ruling was written from — two slices deriving one section in one wave, the
second losing its whole tick to an add/add conflict — is reachable again. The
reasoning the gate states for not refusing is that the cursor is "a cursor on
trunk that this commit neither wrote nor can repair, so a refusal would wall
every drain off a file no tick could fix". That reasoning is sound against
refusing the *commit*; it is not an argument against the narrow refusal the
prompt already asks for.

The prose home is declared rather than drifted into: `renderDeriveCursor`'s
own doc (`harness/inboxWindow.ts:207–225`) says the block "states the fact and
rules on nothing", and that the ruling is written once in the prompt's
paragraph, citing `engineering.md`, *Narration is the ladder's bottom rung*.
That citation buys one home for the ruling; it does not say the bottom rung is
the right one, and the same section's first bullet puts prose there only
"while nothing mechanical can hold it yet". A gate can hold this one — an
added entry citing the spec locus is decidable with no cursor at all.

Fresh-repo reachability is ordinary, not contrived: a state root whose derive
slice has written no file yet reads as "derive has walked nothing", which is
the arm where every spec section is ahead of the cursor.

## The fork

**A — the gate takes the arm the prompt already rules.** On an unread cursor,
refuse an added entry whose `per` names a path inside the declared spec locus,
by tag and cite, naming the cursor's own failure as the reason. The drain is
never stuck: a spec-locus record routes into the commit body as derive's,
exactly as it does when the cursor reads and the section differs, and every
other record still routes. The spec sentence gains a clause for the arm.

Cost: a drain on a tree with no derive state file can file no spec-locus
entry at all — strictly more than the read-cursor case, which refuses only
the sections that moved. On a repo whose derive slice has never run, that is
every spec entry the drain might have filed, held until one derive tick
writes a cursor.

**B — the spec rules the silence the other way, and the prompt sheds the
sentence.** An unread cursor is a tick that cannot tell the work apart, and
the collision costs one tick while a wall costs the drain its whole spec-locus
routing. Say so in the spec: the refusal needs a cursor, and with none the
drain files as it would have before the ruling. The prompt's closing sentence
then goes, because prose ruling what the gate declines to hold is the bottom
rung with a rung free above it (`engineering.md`, *Narration is the ladder's
bottom rung*).

Cost: the incident's own shape stays reachable on a fresh state root, with
nothing but the drain's restraint between it and a lost tick.

## Recommendation

**A.** The ruling's own weighing — a few git reads against a lost agent tick —
reads the same with the cursor missing as with it present, and the window is
the one where the drain is least able to judge. The asymmetry B accepts is the
one the incident commit rejected when it declined to leave this to the prompt.
A's cost is bounded by a single derive tick, and a fresh repo has one of those
ahead of it regardless.

What A needs that is not here: a spec clause for the unread arm. The gate
refusing on a condition the spec does not state would be the package deciding
a ruling, which is not a plan tick's to write either.

## Checked

- `spec/harness.md`, *A spec commit has one deriver* and *Plan state as
  declared state*, read whole: neither rules an absent or unreadable cursor.
- `spec/harness.md`, *The gates the discipline needs*: states the producer
  narrowing the gate is wired by, not its behaviour over an unread cursor.
- `215a86b1a`'s commit body (the ruling's own rejected alternatives): rejects a
  lock between slices and handing the cursor across them; says nothing about
  the cursor being unreadable.
- `harness/gates.ts` `deriveCursorAt` and `oneDeriverGate`, and
  `harness/prompts/plan-inbox.md:73`, both on this tree.
