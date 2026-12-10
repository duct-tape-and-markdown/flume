/**
 * The markdown page reader — one home for the cuts every doc pin in this
 * suite makes: which lines of a page are headings, the section one of them
 * opens, the bullet a lead opens, and the sentences a section spends on one
 * exit code (`.claude/rules/engineering.md`, *A module is one job*). Eight
 * copies across five test files preceded it, each new pin copying whichever
 * was nearest, and they disagreed on both rules below — what closes a
 * section, and whether a fenced `# ` line is a heading at all.
 *
 * Not *.test.ts, so neither vitest lane collects it as a suite of its own.
 */

/** A heading line, capturing the level it opens. */
const HEADING = /^(#{1,6}) /;

/** A line that opens or closes a fenced block. */
const FENCE = /^\s*(?:```|~~~)/;

/**
 * One line the renderer shows as prose, and the 1-based line it sits on.
 *
 * The one spelling of that pair: a page's prose line, a shipped help page's
 * line and a doc comment's line are the same shape, and the readers that
 * render a run of them take it whichever text the run came out of
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */
export interface ProseLine {
  /** The 1-based line of the text holding it. */
  readonly line: number;
  /** The line verbatim, whatever markup it carries. */
  readonly text: string;
}

/**
 * Every line of a page outside a fenced block, in page order — the one read
 * of what a fence covers, which every reader below and the page-citation
 * scans share (`.claude/rules/engineering.md`, *A module is one job*). A
 * fenced block is a sample: its `# ` lines are not headings, its bullets are
 * not leads, and its backticked spans are code rather than a citation the
 * prose makes.
 *
 * A blank line is prose and is kept: it is what ends a list, so a reader that
 * dropped it would run a paragraph on as the last bullet's tail.
 */
export function proseLines(page: string): ProseLine[] {
  return fenceWalk(page)
    .filter((walked) => !walked.fence && !walked.fenced)
    .map(({ line, text }) => ({ line, text }));
}

/**
 * Every fenced block of a page, in page order, as the body between its own
 * fence lines — the complement of {@link proseLines}, off the same walk, so a
 * sample and the prose around it cannot disagree about where the fence opened.
 *
 * The body alone: the fence lines and whatever info string they carry are the
 * renderer's business, while the body is what the page shows a reader. A fence
 * the page never closes yields nothing rather than running to the end — an
 * unclosed sample is the same non-block `proseLines` already treats it as.
 */
export function fencedBlocks(page: string): string[] {
  const blocks: string[] = [];
  let body: string[] | undefined;

  for (const { text, fence, fenced } of fenceWalk(page)) {
    if (fence) {
      if (body === undefined) body = [];
      else {
        blocks.push(body.join("\n"));
        body = undefined;
      }
    } else if (fenced) body?.push(text);
  }

  return blocks;
}

/** One line of a page, with what the fence walk makes of it. */
interface WalkedLine extends ProseLine {
  /** Whether the line itself opens or closes a fenced block. */
  readonly fence: boolean;
  /** Whether the line sits inside one, its own fence lines excluded. */
  readonly fenced: boolean;
}

/**
 * The page's one read of what a fence covers: every line, tagged with whether
 * it delimits a block and whether it sits inside one. Both readers above take
 * their answer from this rather than each toggling a flag of its own
 * (`.claude/rules/engineering.md`, *A module is one job*).
 */
function fenceWalk(page: string): WalkedLine[] {
  const walked: WalkedLine[] = [];
  let fenced = false;

  for (const [index, text] of page.split(/\r?\n/).entries()) {
    const fence = FENCE.test(text);
    if (fence) fenced = !fenced;
    walked.push({ line: index + 1, text, fence, fenced: fenced && !fence });
  }

  return walked;
}

/**
 * One section of a markdown page: the heading line `heading` names through
 * the line before the next heading at the same or a higher level — its own
 * deeper subsections included, since a claim demoted into one is still
 * inside the section a reader is in.
 *
 * Fenced blocks are not read for headings. A page that quotes shell (`# tune:
 * edit ...`, a commented sample) carries lines that look like a level-1
 * heading and close nothing, and a cut that honoured them would end a section
 * at its own first example.
 *
 * A heading no line matches yields the empty string rather than throwing:
 * the cut is a pure read, and each call site anchors the span it got — an
 * empty span reds on that anchor, where the message a reader needs already
 * is.
 */
export function sectionOf(page: string, heading: string | RegExp): string {
  const lines = page.split(/\r?\n/);
  const matches = headingMatcher(heading);
  const headings = headingsOf(lines);

  const at = headings.findIndex((found) => matches(found.line.trimEnd()));
  if (at === -1) return "";
  const opened = headings[at]!;
  const closer = headings.slice(at + 1).find((found) => found.level <= opened.level);

  return lines.slice(opened.index, closer?.index ?? lines.length).join("\n");
}

/** One heading the page opens, at the line it sits on. */
interface HeadingLine {
  /** The line's 0-based index into the page. */
  readonly index: number;
  /** How many `#` the heading opens with. */
  readonly level: number;
  /** The heading line verbatim, fence and text together. */
  readonly line: string;
}

/**
 * Every heading the page opens, in page order, fenced blocks skipped by the
 * rule above. One walk, so a cut and a heading read of the same page agree on
 * what a heading is.
 */
function headingsOf(lines: readonly string[]): HeadingLine[] {
  const found: HeadingLine[] = [];

  for (const { line: at, text } of proseLines(lines.join("\n"))) {
    const level = HEADING.exec(text)?.[1]?.length;
    if (level === undefined) continue;
    found.push({ index: at - 1, level, line: text });
  }

  return found;
}

/**
 * Every heading line of a page, verbatim and in page order — what an anchor
 * read needs (`tests/helpers/pageAnchors.ts`), which is the same set the cut
 * above walks rather than a second reading of what a heading is.
 */
export function headingLines(page: string): string[] {
  return headingsOf(page.split(/\r?\n/)).map((found) => found.line);
}

/** The `#` run a heading opens with, and the space between it and its text. */
const HEADING_OPENING = /^#{1,6} +/;

/**
 * A line whose lead the page bolds — the marker that opens the line through
 * the `**` that opens the lead. Two markers open one: a list marker, the same
 * ones `walkOf` reads, because a section names its members one way whether or
 * not a citation points at one of them; and a blockquote's `>`, because a
 * banner states its claims as bolded leads the way a list does, and a claim a
 * page states that way is one a comment cites.
 *
 * Anchored at the line, either way: a bolded run a sentence carries part-way
 * through is emphasis the renderer shows and nothing a citation names.
 */
const BOLD_LEAD = /^[ \t]*(?:[-*] +|>[ \t]*)\*\*/;

/** A blockquote's own marker, on a line the page wraps into the quote. */
const QUOTE_MARKER = /^[ \t]*>[ \t]*/;

/**
 * One bolded lead, from the `**` at `opened` through the `**` that closes it,
 * with the page's own wrapping folded out — a lead is a phrase, and where a
 * phrase breaks across source lines is the formatter's business.
 *
 * A blockquote's marker is part of that wrapping: the phrase a banner breaks
 * across two quoted lines carries a `>` the renderer never shows, so it is
 * folded out with the indentation beside it. The quote's own blank line is
 * that marker alone, which ends the block the way a bare blank line does.
 *
 * A lead nothing closes before the block ends yields nothing rather than
 * running to the end of the page: a `**` the author never closed is emphasis
 * the renderer drops, not a title anything cites.
 */
function boldLeadAt(
  lines: readonly string[],
  from: number,
  opened: number,
): string | undefined {
  let joined = (lines[from] ?? "").slice(opened).trimEnd();
  for (let at = from; ; ) {
    const closes = joined.indexOf("**");
    if (closes !== -1) return joined.slice(0, closes);
    at += 1;
    const next = lines[at];
    if (next === undefined) return undefined;
    const wrapped = next.replace(QUOTE_MARKER, "").trim();
    if (wrapped === "" || FENCE.test(wrapped)) return undefined;
    joined = `${joined} ${wrapped}`;
  }
}

/** The sentence punctuation a bolded lead's own `**` happens to cover. */
const LEAD_TERMINATOR = /[.:;,]+$/;

/**
 * Every title the page's own structure offers a citation: each heading's
 * text, and the bolded lead of each bullet or quoted line. Both in page
 * order, headings first.
 *
 * A page states a claim at three altitudes and a comment cites it at any —
 * `## Loud or nothing` is a section, `- **Verbatim copying is the
 * detector.**` is a bullet inside one, `> **Reading the exit codes.**` is a
 * banner's claim above all of them, and each is the whole of what a cite
 * names. Fenced blocks are skipped on the rule `headingsOf` already carries,
 * so a shell sample's `# ` line mints no title and a bulleted list inside one
 * mints no lead.
 *
 * A lead's title stops before the sentence punctuation its `**` covers: a
 * bullet leads with a fragment and the page punctuates it as a sentence, so
 * the period in `- **Prefer the condition to the era.**` belongs to the
 * prose rather than to the title a reader cites. A heading carries no such
 * punctuation and is taken whole, ordinal and all.
 */
export function sectionTitles(page: string): string[] {
  const lines = page.split(/\r?\n/);
  const titles = headingsOf(lines).map((found) =>
    found.line.replace(HEADING_OPENING, "").trim(),
  );

  for (const { line: at, text } of proseLines(lines.join("\n"))) {
    const opening = BOLD_LEAD.exec(text);
    if (!opening) continue;
    const lead = boldLeadAt(lines, at - 1, opening[0].length);
    if (lead !== undefined) titles.push(lead.trim().replace(LEAD_TERMINATOR, ""));
  }

  return titles;
}

/**
 * A string heading is the heading line exactly; a pattern is matched against
 * one line at a time, so the global and sticky flags are dropped — a match
 * position carried between calls would make one pattern match or miss by
 * call order.
 */
function headingMatcher(heading: string | RegExp): (line: string) => boolean {
  if (typeof heading === "string") return (line) => line === heading;
  const pattern = new RegExp(heading.source, heading.flags.replace(/[gy]/g, ""));
  return (line) => pattern.test(line);
}

/**
 * A backticked bare name — how a page names one member of a set. A spelling
 * that carries anything else (`ctx.flumeDir`, `vitestRunner()`) is the page
 * talking about something the member is reached through, not a naming of it.
 */
const MENTION = /`([A-Za-z][A-Za-z0-9]*)`/g;

/** A bullet opening, through whatever emphasis the page leads its name with. */
const BULLET_LEAD = /(?:^|\n)[-*] (?:\*\*)?$/;

/**
 * The blank line a page separates its blocks with — what ends a list, what
 * bounds a paragraph, and what closes the bulleted run or the table a read
 * below is cut to. One spelling, so a block read, a list close and a
 * per-bullet cut cannot disagree about what a blank line closes.
 */
const BLOCK_BREAK = /\n[ \t]*\n/;

/**
 * One block of a section — a heading, a paragraph, a fenced sample, or a run
 * of bullets with no blank line through it — read for the members it names.
 */
interface SetNaming {
  /** The members leading one of the block's bullets, in page order. */
  readonly leads: readonly string[];
  /** Every member the block names, lead or not, in page order. */
  readonly mentions: readonly string[];
}

/**
 * Every block of a section, in page order, read for one set's members. A
 * name outside `members` is some other set's business and is dropped, so the
 * declaration the caller resolved is what decides which tokens are namings.
 */
function setNamingsOf(section: string, members: readonly string[]): SetNaming[] {
  return section.split(BLOCK_BREAK).map((block) => {
    const leads: string[] = [];
    const mentions: string[] = [];
    for (const mention of block.matchAll(MENTION)) {
      const name = mention[1]!;
      if (!members.includes(name)) continue;
      mentions.push(name);
      if (BULLET_LEAD.test(block.slice(0, mention.index))) leads.push(name);
    }
    return { leads, mentions };
  });
}

/**
 * The members a section walks: every one leading a bullet of its own, in page
 * order. A caller compares this against the declaration it resolved, so a
 * member the interface gained and the page skipped, or a bullet the interface
 * no longer declares, reds on one equality.
 *
 * One home for a read three walks over `docs/CHAIN-AUTHORING.md` spelled three
 * ways (`.claude/rules/engineering.md`, *A module is one job*), which is why
 * the bullet lead is matched through the page's emphasis rather than against
 * one section's house style: a walk that bolds its names and one that does not
 * make the same claim.
 */
export function walkOf(section: string, members: readonly string[]): string[] {
  return setNamingsOf(section, members).flatMap((block) => [...block.leads]);
}

/**
 * Every place the section names the set a second time: the members named by a
 * block the walk does not reach, one entry per such block, for the caller to
 * assert empty.
 *
 * The walk is the section's one home for the set, and a listing beside it is
 * the copy that strands when the interface gains a member (*Derived state is
 * computed, never restated beside its source*) — invisible to `walkOf`, which
 * sees bullet leads alone. Two members is the bar: a block naming one is prose
 * referring to a member, which is what running text is for, while a block
 * naming two is the section listing the set. Cross-reference *inside* the walk
 * is left alone — a bullet's body explaining itself against a sibling is the
 * walk doing its job.
 */
export function restatementsOf(
  section: string,
  members: readonly string[],
): string[][] {
  return setNamingsOf(section, members)
    .filter((block) => block.leads.length === 0)
    .map((block) => [...new Set(block.mentions)])
    .filter((named) => named.length > 1);
}

/** A list item's marker, whatever the page indents it by. */
const BULLET_MARKER = /^[ \t]*[-*] /;

/**
 * Where a walk's bullet stops naming the members it is about and starts
 * saying what they decide.
 */
const LEAD_END = " \u2014 ";

/**
 * Every bullet of a section, in page order, each folded to one line with the
 * page's own wrapping taken out — a bullet is a claim, and where it breaks
 * across source lines is the formatter's business. A blank line ends the run,
 * so a paragraph following a list is not read as its last bullet's tail.
 * Fenced blocks are skipped on the rule `headingsOf` already carries.
 *
 * {@link bulletOf} cuts one bullet by the same blank line, so a per-bullet
 * read and a whole-list read cannot disagree about where a bullet ends.
 */
export function bulletsOf(section: string): string[] {
  const bullets: string[] = [];
  let listed = false;

  for (const { text: line } of proseLines(section)) {
    if (BULLET_MARKER.test(line)) {
      bullets.push(line.replace(BULLET_MARKER, "").trim());
      listed = true;
      continue;
    }
    if (line.trim() === "") {
      listed = false;
      continue;
    }
    if (listed) bullets[bullets.length - 1] += ` ${line.trim()}`;
  }

  return bullets;
}

/**
 * Every member a section's walk *claims* — the backticked bare names in each
 * bullet's lead, the span before the em-dash — with no declaration to filter
 * by. `walkOf` answers which declared members the page walks, so a name the
 * declaration no longer carries is invisible to it; this answers what the page
 * asserts, which is what a caller reds a retired member on.
 *
 * The lead, not the whole bullet: a bullet's body names whatever it needs to
 * explain itself — a `per` cite, the `shell` a gate runs under, a sibling
 * member — and none of those is a claim about the set. A bullet with no
 * em-dash is read whole, since a bullet that never stops naming is all lead.
 */
export function leadNamesOf(section: string): string[] {
  return bulletsOf(section).flatMap((bullet) =>
    [...bullet.split(LEAD_END)[0]!.matchAll(MENTION)].map((mention) => mention[1]!),
  );
}

/**
 * One markdown row's cells, trimmed, with the pipes the row opens and closes
 * with dropped — how wide a page pads a cell is the formatter's business, not
 * the row's. A line that is not a row yields nothing.
 */
function cellsOf(row: string): string[] {
  const split = row.trim().split("|");
  return split.slice(1, Math.max(split.length - 1, 1)).map((cell) => cell.trim());
}

/**
 * Every member one markdown table of a section *claims*: the backticked bare
 * name opening each row's first cell, in row order, with no declaration to
 * filter by. {@link leadNamesOf}'s read over a table rather than a bulleted
 * list, and for the same reason — a caller compares the sequence against the
 * declaration it resolved, so one equality reds both on a field no row names
 * and on a row naming a field the declaration dropped, order included where
 * the table claims one.
 *
 * The first cell only: a row's body names whatever it needs to explain itself
 * — a sibling field, the type it carries, the section documenting it — and
 * none of those is a claim about the roster.
 */
export function rowNamesOf(section: string, header: readonly string[]): string[] {
  return tableRowsOf(section, header).flatMap((row) =>
    [...(cellsOf(row)[0] ?? "").matchAll(MENTION)].map((mention) => mention[1]!),
  );
}

/**
 * One row of such a table, verbatim and trimmed, by the member its first cell
 * names — {@link bulletOf}'s read over a table, and cut by the same header
 * cells {@link rowNamesOf} cuts its roster by, so the row a caller reads and
 * the roster it read the member off cannot come from two different tables.
 *
 * A row is one source line: a page that wraps a long role across lines wraps
 * it inside the cell, which the renderer shows as one row, and no read here
 * folds a second line into it.
 *
 * No row for the member, or two, throws rather than yielding an empty string:
 * the caller's next act is asserting what the row *says*, so an empty answer
 * would red as the row saying nothing when the truth is that the page has no
 * such row at all (`bulletOf`'s rule, over the same page).
 */
export function rowOf(
  section: string,
  header: readonly string[],
  member: string,
): string {
  const rows = tableRowsOf(section, header).filter((row) =>
    [...(cellsOf(row)[0] ?? "").matchAll(MENTION)].some(
      (mention) => mention[1] === member,
    ),
  );
  if (rows.length !== 1) {
    throw new Error(
      `the table headed ${JSON.stringify(header)} opens ${rows.length} rows ` +
        `naming ${JSON.stringify(member)}`,
    );
  }

  return rows[0]!.trim();
}

/**
 * The lines of the one table a section opens under `header` — the cut both
 * reads above share, so a roster read and a per-row read cannot disagree
 * about which table they are reading (`.claude/rules/engineering.md`, *A
 * module is one job*).
 *
 * Cut by the header's cells, because a section carries more than one table:
 * `docs/CHAIN-AUTHORING.md`'s phase-declaration section tables `Phase` and
 * `TickContext` under a single heading, and a read of the whole span would
 * walk both as one roster — green over either table skipping a field the
 * other happens to declare. The cells rather than the header line, so
 * re-padding a column is not a rewrite of the cut.
 *
 * A header no block of the section opens, or one two blocks open, throws
 * rather than yielding an empty table: every caller's next act is a claim
 * about rows, and an empty answer would red as the table naming nothing when
 * the truth is that the cut missed.
 */
function tableRowsOf(section: string, header: readonly string[]): string[] {
  const headed = section.split(BLOCK_BREAK).filter((block) => {
    const cells = cellsOf(block.split(/\r?\n/)[0] ?? "");
    return (
      cells.length === header.length && cells.every((cell, at) => cell === header[at])
    );
  });
  if (headed.length !== 1) {
    throw new Error(
      `the section opens ${headed.length} tables headed ${JSON.stringify(header)}`,
    );
  }

  return headed[0]!.split(/\r?\n/);
}

/**
 * A bullet's opening: the list marker through whatever the page delimits the
 * member's name with — the bold run a walk that emphasizes its leads opens
 * with, or the bare backtick a walk that does not. Derived from the lead the
 * caller passed rather than taken as a second parameter: the spelling that
 * finds the bullet is the spelling that ends it at the next one.
 */
const BULLET_OPENING = /^[-*] +(?:\*\*)?`?/;

/**
 * One bullet of a section, from its lead through the line before the next
 * bullet opening the same way *or* the blank line that closes the list,
 * whichever comes first, with the page's own wrapping folded out — a claim is
 * a sentence, and where a sentence breaks across source lines is the
 * formatter's business, not the claim's.
 *
 * The list close is what bounds the last bullet of a list a section does not
 * end with. On the next lead alone that bullet has none, so the cut hands
 * back every paragraph, bolded claim and rendered sample below the walk under
 * its name — and a per-bullet read exists precisely because those neighbours
 * quote the same vocabulary the bullet does, so a bullet gone silent still
 * passes (`.claude/rules/posture-sweep.md`, *A negative assertion over a
 * whole rendered artifact*).
 *
 * `lead` is the bullet's opening verbatim, the member's spelling included:
 * `` - **`tickTimeoutMs`** — ``. One home for a per-bullet read three cases in
 * `tests/examples.test.ts` spelled three ways (`.claude/rules/engineering.md`,
 * *A module is one job*), disagreeing on where a bullet ends — the next bolded
 * lead, the next backticked one, the next list marker of any kind.
 *
 * An absent lead throws rather than yielding the empty span `sectionOf`
 * yields: a caller's next act is asserting what this bullet *says*, so an
 * empty string would red as "the bullet is silent on its class" when the truth
 * is that the page has no such bullet at all.
 */
export function bulletOf(section: string, lead: string): string {
  const opening = BULLET_OPENING.exec(lead)?.[0];
  if (opening === undefined) {
    throw new Error(`not a bullet lead: ${JSON.stringify(lead)}`);
  }

  const at = section.indexOf(lead);
  if (at === -1) {
    throw new Error(`the section has no bullet led by ${JSON.stringify(lead)}`);
  }

  const rest = section.slice(at + lead.length);
  const closers = [rest.indexOf(`\n${opening}`), rest.search(BLOCK_BREAK)].filter(
    (found) => found !== -1,
  );
  const body = closers.length === 0 ? rest : rest.slice(0, Math.min(...closers));

  return `${lead}${body}`.replace(/\s+/g, " ").trim();
}

/**
 * How a `docs/CLI.md` section names an exit code: a backticked bare integer
 * introduced by the word "exit" — "exits `69`", "refuses (exit `1`)", "Exit
 * code stays `0`" — and that context is what makes a read of it a claim about
 * the verb's range rather than about any number the prose happens to
 * backtick. These sections also backtick integers that are values (`--max`'s
 * default), and a value read as a code would put the page permanently at odds
 * with every producer. The window between the word and the code admits no
 * backtick, so the two must sit in one clause.
 *
 * One home for the two reads below — the whole range a section names, and the
 * sentences it spends on one code (`.claude/rules/engineering.md`, *A module
 * is one job*). `matchAll` works over a clone, so this global pattern carries
 * no match position between calls.
 *
 * One introducing verb per code is the convention the page states in its own
 * banner (`docs/CLI.md`, *Reading the exit codes*), for its readers and its
 * authors alike. A section that states a later code trailing a sibling under
 * one leading "Exits" puts it where every read here is blind; the every-verb
 * range case in `tests/cliHelp.test.ts` reds on that, naming the convention
 * in its message.
 */
const NAMED_EXIT_CODE = /\bexits?\b[^`\n]{0,24}`(\d+)`/gi;

/** The exit codes a `docs/CLI.md` section names, read by the rule above. */
export function namedExitCodes(section: string): number[] {
  const codes = new Set<number>();
  for (const [, code] of section.matchAll(NAMED_EXIT_CODE)) {
    codes.add(Number(code));
  }
  return [...codes].sort((a, b) => a - b);
}

/**
 * Where one sentence of such a section ends and the next one opens: a period,
 * then the whitespace before the next sentence's own opening — an upper-case
 * letter, a backticked span, an opening paren, or the `**` a paragraph led by
 * a bolded phrase opens with.
 *
 * The bolded arm is what keeps a window inside its own paragraph. A page
 * states one flag's behavior in a paragraph led by a bolded name, and a lead
 * is neither a capital nor a backtick: without this arm the blank line before
 * it breaks nothing, so that paragraph reads as the tail of the last sentence
 * of the paragraph above, and a window cut for a code stated there carries
 * prose about an arm it is not about.
 */
const SENTENCE_BREAK = /(?<=\.)\s+(?=\*\*|[A-Z`(])/;

/**
 * The sentences of a `docs/CLI.md` section that name one exit code — the
 * window a claim about *that* code's causes is read from.
 *
 * Scoped rather than section-wide on purpose: a section documents a verb's
 * whole range, so a set read off all of it turns on whatever the neighbouring
 * arms happen to quote rather than on the arm the case is about
 * (`.claude/rules/posture-sweep.md`, *A negative assertion over a whole
 * rendered artifact*). A sentence ends at the break above — the page's own
 * arms are one sentence each, semicolons and em-dashes included.
 */
export function sentencesNamingExitCode(section: string, code: number): string[] {
  return section
    .split(SENTENCE_BREAK)
    .filter((sentence) =>
      [...sentence.matchAll(NAMED_EXIT_CODE)].some(
        ([, named]) => Number(named) === code,
      ),
    );
}
