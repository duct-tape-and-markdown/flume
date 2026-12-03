/**
 * The unit a posture phrase is compared as (`spec/harness.md`, *The frontier
 * is read off git*): a page's text folded and cut into sentences
 * (`foldedSentences`, `harness/sentences.ts`).
 *
 * **Driven on text, not on a repository.** The cut is a rule about prose, and
 * the cases that matter are its edges — a wrap, a blank line, a period a
 * filename carries, a sentence closing inside a parenthesis. The same rule
 * read through git is `tests/harnessWindows.test.ts`'s, where what a changed
 * sentence arms is the claim.
 */

import { expect, it } from "vitest";

import { foldedSentences } from "../harness/sentences.ts";

it("a page's sentences are its text with every run of whitespace folded to one space", () => {
  // Wraps, a blank line, an indent, and a carriage return — every shape a
  // re-render moves, and none of them part of a sentence.
  expect(
    foldedSentences(
      "A ruling that wraps\nacross two lines.\r\n\n  - A second ruling,\n    itself re-indented.\n",
    ),
  ).toEqual([
    "A ruling that wraps across two lines.",
    "- A second ruling, itself re-indented.",
  ]);
});

it("a period a filename carries cuts no sentence", () => {
  // The cut keys on the space after the punctuation, which is what tells the
  // end of a sentence from a dot inside a word.
  expect(
    foldedSentences("Read `gitRange.ts` first. Then the window beside it."),
  ).toEqual(["Read `gitRange.ts` first.", "Then the window beside it."]);
});

it("a sentence closing inside a parenthesis is cut after the closer", () => {
  expect(
    foldedSentences("A ruling. (And its aside.) A ruling after it.\n"),
  ).toEqual(["A ruling.", "(And its aside.)", "A ruling after it."]);
});

it("a page of whitespace alone carries no sentence", () => {
  // The empty answer spelled explicitly: a page the range emptied has
  // nothing to pair against, which is a deletion of everything it stated and
  // never one empty sentence (`.claude/rules/engineering.md`, *A green
  // verdict is proven non-vacuous*).
  expect(foldedSentences("\n\n   \n")).toEqual([]);
  expect(foldedSentences("")).toEqual([]);
});
