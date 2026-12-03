/**
 * The unit a posture phrase is compared as (`spec/harness.md`, *The frontier
 * is read off git*): a page cut at its blank lines, then folded and cut into
 * sentences (`foldedSentences`, `harness/sentences.ts`).
 *
 * **Driven on text, not on a repository.** The cut is a rule about prose, and
 * the cases that matter are its edges — a wrap, a blank line, a heading, a
 * period a filename carries, a sentence closing inside a parenthesis. The
 * same rule read through git is `tests/harnessWindows.test.ts`'s, where what
 * a changed sentence arms is the claim.
 */

import { expect, it } from "vitest";

import { foldedSentences } from "../harness/sentences.ts";

it("a page's sentences fold every run of whitespace inside a piece to one space", () => {
  // Wraps, an indent, and a carriage return — every shape a re-render moves
  // inside a paragraph, and none of them part of a sentence.
  expect(
    foldedSentences(
      "A ruling that wraps\nacross two lines.\r\n  - A second ruling,\n    itself re-indented.\n",
    ),
  ).toEqual([
    "A ruling that wraps across two lines.",
    "- A second ruling, itself re-indented.",
  ]);
});

it("a page is cut at every blank line before each piece's whitespace is folded", () => {
  // A piece closing with no punctuation ends at its blank line all the same,
  // so the fold never reaches across one.
  expect(
    foldedSentences(
      "- A list item closing on no punctuation\n\n  \n| a | row |\n\nA ruling after them.\n",
    ),
  ).toEqual([
    "- A list item closing on no punctuation",
    "| a | row |",
    "A ruling after them.",
  ]);
});

it("a heading stands as a phrase of its own rather than joining the sentence after it", () => {
  // The shape the whole-page fold fused: a heading carries no closing
  // punctuation, so folding its blank line away made it the first words of
  // whatever paragraph followed — text a move changes on one side and not
  // the other.
  expect(foldedSentences("## A heading\n\nA ruling after it.")).toEqual([
    "## A heading",
    "A ruling after it.",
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

it("a paragraph split between two sentences carries the same phrases as the unsplit page", () => {
  // What the unit is for: the reflow a re-render performs changes no phrase,
  // and cutting at the blank line the split introduced keeps it that way
  // (`spec/harness.md`, *The frontier is read off git*).
  const unsplit = foldedSentences(
    "A ruling that wraps across\ntwo lines. A second ruling beside it.\n",
  );
  expect(unsplit).toHaveLength(2);
  expect(
    foldedSentences(
      "A ruling that wraps\nacross two lines.\n\nA second ruling beside it.\n",
    ),
  ).toEqual(unsplit);
});

it("a page of whitespace alone carries no sentence", () => {
  // The empty answer spelled explicitly: a page the range emptied has
  // nothing to pair against, which is a deletion of everything it stated and
  // never one empty sentence (`.claude/rules/engineering.md`, *A green
  // verdict is proven non-vacuous*).
  expect(foldedSentences("\n\n   \n")).toEqual([]);
  expect(foldedSentences("")).toEqual([]);
});
