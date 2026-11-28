# The vitest runner's call-site comment restates the second-reporter fact

Source: interactive session, after ruling the question into
`.claude/rules/platform-facts.md`, *vitest's JSON reporter can claim success
over a non-zero exit*.

The comment at the `--reporter=dot` append in `harness/vitestRunner.ts`
carries the measurement that makes the append necessary: under the JSON
reporter alone the unhandled-error account is in no field and on neither
stream. The page now owns that fact and its expiry trigger. Shrink the comment
to a pointer (`engineering.md`, *Narration is the ladder's bottom rung*).
