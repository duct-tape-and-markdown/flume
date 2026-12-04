/**
 * The host fence's two arms, over the words each shell leaves live.
 *
 * `hostShellWord` (`src/shellWord.ts`) is keyed by the shell that reads the
 * word, and the two shells are not equally able: the posix single fence
 * suspends everything inside it, while the `cmd.exe` double fence still
 * expands `%VAR%` and `!VAR!` and still ends at a quote. So one arm always
 * answers and the other is partial, and what the partial arm does with a
 * word it cannot carry is the behaviour these cases pin — a refusal naming
 * the word, never a value fenced in name only
 * (`.claude/rules/engineering.md`, *Loud or nothing*).
 *
 * The platform read is stubbed, because both arms have to be exercisable
 * from either host: the fence reads `process.platform` at call time for
 * exactly that reason, and a win32-only case would be a case this repo's
 * default lane never runs.
 *
 * The composer rides along in the same file rather than in the budget hook's
 * own: what is being pinned there is not the hook's argv but that a word the
 * fence refuses leaves `budgetHookCommand` (`src/budgetHook.ts`) as a throw
 * instead of a command line, which is this module's refusal reaching its
 * caller.
 */

import { expect, it } from "vitest";

import { budgetHookCommand } from "../src/budgetHook.ts";
import { hostShellWord, shellWord } from "../src/shellWord.ts";
import { withPlatform } from "./helpers/fakeAgentChild.ts";

/** A declaration whose line composes on any host that can fence its words. */
const BUDGET = { contextWindow: 200_000, thresholds: [0.7] };

it("hostShellWord refuses a word carrying a cmd.exe metacharacter when process.platform reads win32", async () => {
  await withPlatform("win32", async () => {
    // One arm per byte the double fence leaves live: the quote, which ends
    // the fence rather than surviving inside it; the caret `cmd.exe` acts
    // on; and the two expansions it performs within a fence.
    for (const word of [
      'C:\\wt\\a"b',
      "C:\\wt\\a^b",
      "C:\\wt\\%USERPROFILE%",
      "C:\\wt\\!PATH!",
    ]) {
      expect(() => hostShellWord(word)).toThrow(/cannot be fenced as one word/);
    }
    // The refusal names the word and the byte that stopped it: a caller
    // composing a line of several words is otherwise told only that one of
    // them was impossible.
    expect(() => hostShellWord("C:\\tools\\node%20v22\\node.exe")).toThrow(
      "`C:\\tools\\node%20v22\\node.exe` cannot be fenced",
    );
    expect(() => hostShellWord("C:\\tools\\node%20v22\\node.exe")).toThrow(
      "`%` is still live",
    );
    // What the fence does suspend still takes it — a space is the case the
    // win32 arm exists for, so the refusal is a verdict on the byte rather
    // than on every fenced word.
    expect(hostShellWord("C:\\Program Files\\node.exe")).toBe(
      '"C:\\Program Files\\node.exe"',
    );
  });
});

it("budgetHookCommand on a win32 platform refuses rather than composing a hook line whose expansion cmd.exe would rewrite", async () => {
  // The interpreter is a word of the composed line and a path this package
  // never chose: a node unzipped under a directory carrying `%` is how a
  // value the fence cannot carry reaches the composer, with no declaration
  // the chain could have spelled differently.
  const execPath = Object.getOwnPropertyDescriptor(process, "execPath")!;
  Object.defineProperty(process, "execPath", {
    ...execPath,
    value: "C:\\tools\\node%20v22\\node.exe",
  });
  try {
    await withPlatform("win32", async () => {
      expect(() => budgetHookCommand(BUDGET)).toThrow(
        "C:\\tools\\node%20v22\\node.exe",
      );
    });
    // The same declaration and the same interpreter path on a host whose
    // fence suspends that byte: the refusal above belongs to the shell, not
    // to the declaration.
    await withPlatform("linux", async () => {
      expect(budgetHookCommand(BUDGET)).toContain("--context-window 200000");
    });
  } finally {
    Object.defineProperty(process, "execPath", execPath);
  }
});

it("hostShellWord still returns the unfenced fast path for an ordinary path on either platform", async () => {
  for (const platform of ["win32", "linux"] as const) {
    await withPlatform(platform, async () => {
      // Forward slashes and option punctuation only, so the one answer is
      // the fast path's on both hosts rather than two different fences.
      expect(hostShellWord("/home/me/repo/node_modules/.bin/tsx")).toBe(
        "/home/me/repo/node_modules/.bin/tsx",
      );
      expect(hostShellWord("--context-window")).toBe("--context-window");
      expect(hostShellWord("200000")).toBe("200000");
    });
  }
});

it("hostShellWord on posix is still shellWord's single fence", async () => {
  await withPlatform("linux", async () => {
    // Read off the fence that owns the rule rather than respelled here, and
    // beside it the one literal that says what that rule produces.
    expect(hostShellWord("a $b `c`")).toBe(shellWord("a $b `c`"));
    expect(hostShellWord("a $b `c`")).toBe("'a $b `c`'");
    // Every byte the win32 arm refuses is ordinary inside this fence, which
    // suspends all of them — including the quote the other fence ends at.
    expect(hostShellWord('%VAR% !VAR! ^ "')).toBe(`'%VAR% !VAR! ^ "'`);
  });
});
