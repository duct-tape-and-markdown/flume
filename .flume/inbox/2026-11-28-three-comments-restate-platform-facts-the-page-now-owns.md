# Three code comments restate platform facts the page now owns

Source: interactive session, after ruling three parked questions into
`.claude/rules/platform-facts.md`.

- `tests/harnessRunner.test.ts` (near the unlistable-tree case): the comment
  credits the hoisted store `.pnpm/node_modules` and restates the measurement.
  Both are now on the page under *A pnpm `.bin` shim can resolve its own tool
  from every tree*, which also refutes the hoisted-store attribution. Shrink it
  to a pointer.
- `src/chainLoad.ts`: the doc comment states the conditional `tsImport`
  re-evaluation measurement inline. The page now carries it (*A plain
  `import()` is pinned; `tsImport` re-reads*). Shrink it to a pointer.
- `tests/harnessRunner.test.ts`: the `--` that ends a `process.execPath -e`
  fixture's arguments is inert where the runner leads its appended flags with
  a subcommand, and its comment credits the `--` for something the positional
  does. Per *`node -e <code>` parses later `--opts` as node's own*, it is
  needed only where no positional leads the flags. Entry
  `THE-RUNNERS-SPAWNS-LEAD-THEIR-APPENDED-FLAGS-WITH-A-SUBCOMMAND` may already
  carry this; fold it in if so.

Per `.claude/rules/engineering.md`, *Narration is the ladder's bottom rung*:
the promoting commit shrinks the prose. The page edit happened in an
interactive session, so the shrink is build's.
