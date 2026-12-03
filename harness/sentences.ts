/**
 * The unit a posture phrase is compared as: a page cut at every blank line,
 * each piece's runs of whitespace folded to one space and cut after each
 * sentence's closing punctuation (`spec/harness.md`, *The frontier is read
 * off git*).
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
 *
 * **Why the blank line is not whitespace.** Folding it like a wrap would fuse
 * the text on either side of it into one phrase, and prose that closes with no
 * punctuation — a heading, a table row, a list item — would carry whatever
 * paragraph happens to follow it. That phrase then cuts differently on each
 * side of a move, because what follows the heading is exactly what the move
 * changed. A blank line is the one whitespace a reflow does not introduce or
 * remove, so it bounds the fold instead of disappearing into it.
 */

/**
 * The sentences `text` carries, in its own order — `[]` for text with no
 * non-whitespace in it at all.
 *
 * The page is cut at its blank lines ({@link BLANK_LINE}) before anything is
 * folded, so a piece closing without punctuation stands as a phrase of its
 * own rather than joining the piece after it. Each piece is then folded to
 * one line and cut after a sentence's closing punctuation and the closers
 * that may ride it ({@link SENTENCE_CUT}), and nowhere else: by then the
 * piece is one line, so the end of a sentence is punctuation with a space
 * after it, and the period inside a dotted filename has none. An abbreviation
 * that does carry one cuts a sentence in two, which costs the comparison a
 * smaller unit and never a wrong verdict — both revisions of a page are cut
 * by the same rule, so a fragment either side still carries pairs off exactly
 * as a whole sentence does.
 */
export const foldedSentences = (text: string): string[] =>
  text.split(BLANK_LINE).flatMap((piece) => {
    const folded = piece.replace(/\s+/g, " ").trim();
    return folded === "" ? [] : folded.split(SENTENCE_CUT);
  });

/**
 * Where a page is cut into pieces: a line break, a line carrying nothing but
 * whitespace, and the line break that closes it.
 *
 * `[^\S\n]` is whitespace that is not a line break, so the blank line's own
 * indent and the carriage return a CRLF page spells it with are inside the
 * match while a second blank line is not — two of them in a row cut twice and
 * leave an empty piece between, which carries no sentence and so is dropped.
 */
const BLANK_LINE = /\n[^\S\n]*\n/;

/**
 * Where a folded piece is cut: at the space after a sentence's closing
 * punctuation, including the closers a sentence ends inside — a parenthesis,
 * a bracket, a quote, a backticked span.
 *
 * The space is the separator rather than a boundary kept on either side, so
 * each sentence is handed back without the whitespace that joined it to the
 * next; the lookbehind is what keeps the punctuation with the sentence it
 * closes. A folded piece has exactly one space between any two words, so
 * there is no run here to consume.
 */
const SENTENCE_CUT = /(?<=[.!?][)\]"'`]*) /;
