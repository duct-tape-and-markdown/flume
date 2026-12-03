/**
 * The unit a posture phrase is compared as: a page's whole text, every run of
 * whitespace folded to one space, cut after each sentence's closing
 * punctuation (`spec/harness.md`, *The frontier is read off git*).
 *
 * **This module knows nothing about git, pages or slices.** It is handed text
 * and answers in sentences. Which revisions a page is read at, and what a
 * sentence the range gained or lost arms, belong to the reader that draws the
 * delta (`changedSentences`, `harness/gitRange.ts`).
 *
 * **Why a sentence and not a line.** A line is an artifact of where a page's
 * author or a formatter put the wrap, so a re-render that only reflowed a
 * page — a wrap moved, a paragraph split, a list re-indented — changes every
 * line it touched while changing nothing a phrase requires. The fold is what
 * makes the unit the prose rather than its layout.
 */

/**
 * The sentences `text` carries, in its own order — `[]` for text with no
 * non-whitespace in it at all.
 *
 * The cut falls after a sentence's closing punctuation and the closers that
 * may ride it ({@link SENTENCE_CUT}), and nowhere else: by then the text is
 * one line, so the end of a sentence is punctuation with a space after it,
 * and the period inside a dotted filename has none. An abbreviation that
 * does carry one cuts a sentence in two, which costs the comparison a smaller
 * unit and never a wrong verdict — both revisions of a page are cut by the
 * same rule, so a fragment either side still carries pairs off exactly as a
 * whole sentence does.
 */
export const foldedSentences = (text: string): string[] => {
  const folded = text.replace(/\s+/g, " ").trim();
  return folded === "" ? [] : folded.split(SENTENCE_CUT);
};

/**
 * Where a folded page is cut: at the space after a sentence's closing
 * punctuation, including the closers a sentence ends inside — a parenthesis,
 * a bracket, a quote, a backticked span.
 *
 * The space is the separator rather than a boundary kept on either side, so
 * each sentence is handed back without the whitespace that joined it to the
 * next; the lookbehind is what keeps the punctuation with the sentence it
 * closes. A folded page has exactly one space between any two words, so there
 * is no run here to consume.
 */
const SENTENCE_CUT = /(?<=[.!?][)\]"'`]*) /;
