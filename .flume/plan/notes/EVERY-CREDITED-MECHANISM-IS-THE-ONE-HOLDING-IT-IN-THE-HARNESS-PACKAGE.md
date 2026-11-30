# Eight warrants re-credited; one twin site came with them

All eight landed. Two readings worth the next tick's attention.

**A ninth site, same sentence.** `harness/prompts.ts:281` — the
`PROTOCOL_LINE` arg's own doc in `sharedPromptArgs` — carried the identical
"the one span all four spelled alike" about the identical value that :581
carried. Fixed in the same commit rather than left standing beside its twin;
the entry named eight, so the count in a later `plan:` body is nine.

**The provisioning warrant was wrong in a second way the entry did not
name.** `refuseUnreadableTree`'s paragraph did not only mis-credit the
per-tree refusal — the repository root it probes is *not* one of the trees
the package provisions. The roots `provisioning` is ever called over are a
wave's worktree, a plan slice's, and the base checkout the runner plants
(`provisioning.ts:228`, `toolRun.ts:222`); nothing passes `repoRoot`. The
paragraph above the one I edited still lists "the base checkout the runner
judges at" as a tree the installer strands, which is true, but a reader could
take it for the probed one. The rewritten warrant makes the root an explicit
proxy and puts the verdict at `setupWorktree`'s own refusal, so the load
probe's soundness no longer rests on the root being a provisioned tree.

Worth a look: that load refusal can therefore reject a chain whose declared
`setup.directories` exist only in a provisioned tree (a directory absent from
the root's working tree, present in HEAD, or created by a `restore` — though
the arm only fires with no `restore` declared). Behavior unchanged here, and
the refusal is still `Loud or nothing` over an input it could not read, but
nobody has ruled on whether a load-time refusal is the right answer for a
consumer whose install directory is cut, not committed. No inbox record left
for it — plan's call whether it is a question.
