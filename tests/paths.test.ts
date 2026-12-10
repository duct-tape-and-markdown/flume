import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { chainLoadGate, writablePathsGate } from "../src/builtinGates.ts";
import { loadChainModule } from "../src/chainLoad.ts";
import type { GateContext } from "../src/Gate.ts";
import type { Phase } from "../src/Phase.ts";
import type { PendingEntry } from "../src/PendingSchema.ts";
import { RUNTIME_IGNORES } from "../src/runtimeIgnores.ts";
import {
  CHAIN_MODULE_NAME,
  chainModulePath,
  computeStateRootRel,
  entryWriteScope,
  entryWriteScopeUnion,
  foreignGlobForm,
  gitPath,
  matchesAny,
  namespacedJoin,
  oneLinePath,
  plainPath,
  queueFenceViolations,
  resolvePendingDir,
  slugify,
  STATE_ROOT_NAMES,
  stopFlagPath,
  tickVerdictDir,
  tickVerdictPath,
  tickVerdictsLogPath,
  worktreesBase,
} from "../src/paths.ts";
import {
  gitPath as indexGitPath,
  matchesAny as indexMatchesAny,
  namespacedJoin as indexNamespacedJoin,
  slugify as indexSlugify,
  stopFlagPath as indexStopFlagPath,
} from "../src/index.ts";

import { mkTempDir } from "./helpers/fixtureRoot.ts";

// The win32 MAX_PATH idiom (`toNamespacedPath(join(...))`) is pinned by
// source scan in tests/Baton.test.ts, not here: `namespacedJoin` *is* that
// expression, so any test comparing the two asserts the body against itself
// and cannot go red. See .claude/rules/platform-facts.md, "Windows MAX_PATH
// (~260 chars) breaks fs calls with no long component".

// `plainPath` is the idiom's other direction and does go red here, because
// the alphabet it undoes is not its own: `win32.toNamespacedPath` is node's
// real composer, answering in win32's alphabet on every host, so the
// round-trip is read against the writer rather than against a second
// spelling of the inverse (.claude/rules/engineering.md, "A seam gate reads
// what the real writer wrote").
describe("plainPath — win32's namespaced alphabet, undone", () => {
  it("undoes win32's own toNamespacedPath over a drive path and a UNC share alike", () => {
    const drive = String.raw`C:\pnpm-store\flume\dist\cli.js`;
    const unc = String.raw`\\build-host\tools\flume\dist\cli.js`;
    // The vacuity pin the round-trip rides: a composer that stopped prefixing
    // would leave `plainPath` a no-op and both assertions below green.
    expect(win32.toNamespacedPath(drive)).not.toBe(drive);
    expect(win32.toNamespacedPath(unc)).not.toBe(unc);

    expect(plainPath(win32.toNamespacedPath(drive))).toBe(drive);
    expect(plainPath(win32.toNamespacedPath(unc))).toBe(unc);
  });

  it("leaves a path that is in no namespaced alphabet alone, so the fold needs no platform test", () => {
    // Why the fold is unconditional: a posix path is rooted at `/` and a
    // posix `realpathSync` answers absolute, so neither can carry the prefix
    // this strips — and a name that merely contains backslashes is not one.
    expect(plainPath("/home/dev/flume/src/cli.ts")).toBe("/home/dev/flume/src/cli.ts");
    expect(plainPath(String.raw`/home/dev/odd\\?\name`)).toBe(
      String.raw`/home/dev/odd\\?\name`,
    );
  });
});

// Mechanism pin (ENTRYWRITESCOPE-SHARED-UNION, per
// .claude/rules/engineering.md "Derived state is computed, never restated
// beside its source"): `effectiveFenceLines` (src/Prompt.ts) and
// `writablePathsGate` (src/builtinGates.ts) used to each spread
// `entryPaths ∪ channelPaths` independently. This pins the shared union
// helper's own behavior — dedup and both-empty-array shapes — so a future
// one-sided edit to one call site can't silently diverge from the other's
// union without also failing here.
describe("entryWriteScopeUnion — entry.files ∪ entryChannelPaths, shared", () => {
  it("dedups entries that appear in both entryPaths and channelPaths", () => {
    expect(
      entryWriteScopeUnion(
        ["src/a.ts", "src/b.ts"],
        ["src/b.ts", "notes/**"],
      ),
    ).toEqual(["src/a.ts", "src/b.ts", "notes/**"]);
  });

  it("dedups duplicates within entryPaths alone", () => {
    expect(entryWriteScopeUnion(["src/a.ts", "src/a.ts"], [])).toEqual([
      "src/a.ts",
    ]);
  });

  it("empty entryPaths: union is exactly channelPaths", () => {
    expect(entryWriteScopeUnion([], ["notes/**", "docs/**"])).toEqual([
      "notes/**",
      "docs/**",
    ]);
  });

  it("empty channelPaths: union is exactly entryPaths", () => {
    expect(entryWriteScopeUnion(["src/a.ts"], [])).toEqual(["src/a.ts"]);
  });

  it("both empty: union is empty", () => {
    expect(entryWriteScopeUnion([], [])).toEqual([]);
  });
});

// Mechanism pin (ENTRY-WRITE-SCOPE-ONE-DERIVATION, per
// .claude/rules/engineering.md "The fix lands at the mechanism"):
// `prependHarnessBlock` (src/Prompt.ts) and `runAfterCommitGates`
// (src/tickAttempt.ts) each used to spell the `assignedEntry &&
// phase.scopeWritesToEntry` test and the `declaredPaths(entry)` /
// `phase.entryChannelPaths ?? []` pair for themselves, sharing only the
// final union — so a one-sided edit could render a fence the write guard did
// not enforce. These pin the single decision both now call: the scoped
// answer, and each way the unscoped answer is reached.
describe("entryWriteScope — the one scoped-or-not decision", () => {
  function phase(overrides: Partial<Phase> = {}): Phase {
    return {
      name: "build",
      description: "test phase",
      promptPath: "prompt.md",
      concurrency: "fanout",
      writablePaths: ["src/**", "tests/**", "notes/**"],
      gates: [],
      handoff: () => [],
      ...overrides,
    };
  }

  function entry(overrides: Partial<PendingEntry> = {}): PendingEntry {
    return {
      tag: "TEST-TAG",
      summary: "test entry",
      per: { path: "spec/pending.md", section: "5. Tests" },
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
      acceptance: "green",
      ...overrides,
    };
  }

  const scoped = entry({
    files: {
      new: [{ path: "src/New.ts", description: "new" }],
      edit: [{ path: "tests/New.test.ts", description: "edit" }],
      retire: ["src/Old.ts"],
    },
  });

  it("the shared entry write scope is the assigned entry's declared files union the phase's channel paths when scopeWritesToEntry is declared", () => {
    const p = phase({
      scopeWritesToEntry: true,
      entryChannelPaths: ["notes/**", "src/New.ts"],
    });

    expect(entryWriteScope(p, scoped, [])).toEqual([
      "src/New.ts",
      "tests/New.test.ts",
      "src/Old.ts",
      "notes/**",
    ]);
    // All three `files` sub-lists contribute, and the channel path that
    // repeats a declared file is deduped rather than listed twice — the
    // union's own shape, reached through this decision.
    expect(entryWriteScope(p, scoped, [])).toEqual(
      entryWriteScopeUnion(
        ["src/New.ts", "tests/New.test.ts", "src/Old.ts"],
        ["notes/**", "src/New.ts"],
      ),
    );
    // `observedFiles` is the partition's input, never the write allowance.
    expect(
      entryWriteScope(p, { ...scoped, observedFiles: ["src/Observed.ts"] }, []),
    ).not.toContain("src/Observed.ts");
    // Channel paths omitted: the scope is the declaration alone, still scoped.
    expect(
      entryWriteScope(phase({ scopeWritesToEntry: true }), scoped, []),
    ).toEqual([
      "src/New.ts",
      "tests/New.test.ts",
      "src/Old.ts",
    ]);
  });

  it("the shared entry write scope is absent when the phase omits scopeWritesToEntry, and when no entry is assigned", () => {
    // Undeclared flag with an entry in hand: unscoped, so `writablePaths`
    // alone binds — not an empty allowance that rejects everything.
    expect(entryWriteScope(phase(), scoped, [])).toBeUndefined();
    expect(
      entryWriteScope(phase({ scopeWritesToEntry: false }), scoped, []),
    ).toBeUndefined();
    // Declared flag, no entry (a singleton tick, or a fanout tick that picked
    // nothing): equally unscoped.
    expect(
      entryWriteScope(phase({ scopeWritesToEntry: true }), undefined, []),
    ).toBeUndefined();
    expect(
      entryWriteScope(
        phase({ scopeWritesToEntry: true, entryChannelPaths: ["notes/**"] }),
        undefined,
        [],
      ),
    ).toBeUndefined();
    expect(entryWriteScope(phase(), undefined, [])).toBeUndefined();
  });

  /** The minimum a `writablePathsGate` run needs: the span's touched paths. */
  const scopeGateCtx = (touchedPaths: string[]): GateContext => ({
    cwd: "/repo",
    repoRoot: "/repo",
    checkoutRoot: "/repo",
    flumeDir: "/repo/.flume",
    stateRootRel: ".flume",
    pendingDir: "/repo/.flume/plan/pending",
    configDir: "/repo/.flume",
    phaseName: "build",
    commitSha: "0".repeat(40),
    baseSha: "b".repeat(40),
    touchedPaths,
    log: () => {},
  });

  // `spec/pending.md`, "The queue is a forest": the scoped allowance is the
  // whole session's footprint, so a file only a step declares is one the
  // session may write. Driven through the real guard the dispatcher
  // configures from this scope, not asserted of the list alone.
  it("the entry-scoped write guard admits a path only one of the entry's steps declared", async () => {
    const p = phase({ scopeWritesToEntry: true });
    const work = entry({
      files: {
        new: [],
        edit: [{ path: "src/New.ts", description: "edit" }],
        retire: [],
      },
    });
    const step: PendingEntry = {
      ...entry({
        tag: "TEST-TAG.1",
        files: {
          new: [],
          edit: [{ path: "tests/New.test.ts", description: "the step's" }],
          retire: [],
        },
      }),
      kind: "step",
      parent: work.tag,
    };
    const stepPath = step.files.edit[0]!.path;

    // The premise: the work entry declares nothing at the step's path, so a
    // scope read over it alone is the pre-fold answer the guard refuses on.
    const own = entryWriteScope(p, work, []);
    expect(own).toEqual(["src/New.ts"]);
    expect(
      (await writablePathsGate(p.writablePaths, own).run(
        scopeGateCtx([stepPath]),
      )).ok,
    ).toBe(false);

    const scope = entryWriteScope(p, work, [step]);
    expect(scope).toEqual(["src/New.ts", stepPath]);
    const admitted = await writablePathsGate(p.writablePaths, scope).run(
      scopeGateCtx([stepPath]),
    );
    expect(admitted.ok).toBe(true);
  });
});

// Mechanism pin (QUEUE-FENCE-PRECHECK-ONE-DERIVATION, per
// .claude/rules/engineering.md "The fix lands at the mechanism"):
// `pendingGate` (src/builtinGates.ts) and `flume check` (src/cliCheck.ts) each
// used to spell the `writablePaths ∪ entryChannelPaths` union and the
// `declaredPaths(e).filter(...)` scan for themselves, so a one-sided edit
// could make the gate and the verb name different offending paths for one
// queue. These pin the single derivation both now call; the two real
// consumers are driven against each other in tests/cliVerbs.test.ts.
describe("queueFenceViolations — the one consumer-phase fence pre-check", () => {
  function consumer(
    writablePaths: string[],
    entryChannelPaths?: string[],
  ): Pick<Phase, "writablePaths" | "entryChannelPaths"> {
    return entryChannelPaths === undefined
      ? { writablePaths }
      : { writablePaths, entryChannelPaths };
  }

  function entry(tag: string, overrides: Partial<PendingEntry> = {}): PendingEntry {
    return {
      tag,
      summary: "test entry",
      per: { path: "spec/pending.md", section: "The pending queue" },
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: { new: [], edit: [], retire: [] },
      acceptance: "green",
      ...overrides,
    };
  }

  const declaring = (tag: string, paths: string[]): PendingEntry =>
    entry(tag, {
      files: {
        new: [{ path: paths[0]!, description: "new" }],
        edit: paths.slice(1).map((path) => ({ path, description: "edit" })),
        retire: [],
      },
    });

  it("names only the declared paths no fence glob admits, keyed by tag, in declaration order", () => {
    const entries = [
      declaring("CLEAN", ["src/a.ts", "src/deep/b.ts"]),
      declaring("OUTSIDE", ["src/a.ts", "docs/guide.md", "spec/loop.md"]),
    ];

    expect(queueFenceViolations(entries, [consumer(["src/**"])])).toEqual([
      { tag: "OUTSIDE", offending: ["docs/guide.md", "spec/loop.md"] },
    ]);
  });

  it("admits a path only the channel globs cover, so the fence is the union and not writablePaths alone", () => {
    const entries = [declaring("NOTES", ["src/a.ts", "notes/NOTES.md"])];

    expect(queueFenceViolations(entries, [consumer(["src/**"])])).toEqual([
      { tag: "NOTES", offending: ["notes/NOTES.md"] },
    ]);
    expect(
      queueFenceViolations(entries, [consumer(["src/**"], ["notes/*.md"])]),
    ).toEqual([]);
  });

  it("an entry survives the union of every consumer, since any one of them could pick it", () => {
    const entries = [declaring("SPLIT", ["src/a.ts", "docs/guide.md"])];
    const build = consumer(["src/**"]);
    const scribe = consumer(["docs/**"]);

    // Each consumer alone rejects one of the two paths...
    expect(queueFenceViolations(entries, [build])).toEqual([
      { tag: "SPLIT", offending: ["docs/guide.md"] },
    ]);
    expect(queueFenceViolations(entries, [scribe])).toEqual([
      { tag: "SPLIT", offending: ["src/a.ts"] },
    ]);
    // ...and together they admit the entry whole.
    expect(queueFenceViolations(entries, [build, scribe])).toEqual([]);
  });

  it("reads declaredPaths and never observedFiles — retired paths count, a tick's reported touches do not", () => {
    const retiring = entry("RETIRE", {
      files: { new: [], edit: [], retire: ["docs/old.md"] },
      observedFiles: ["spec/loop.md"],
    });

    expect(queueFenceViolations([retiring], [consumer(["src/**"])])).toEqual([
      { tag: "RETIRE", offending: ["docs/old.md"] },
    ]);
    expect(
      queueFenceViolations([retiring], [consumer(["src/**", "docs/**"])]),
    ).toEqual([]);
  });

  it("an empty consumer list is an empty fence, so every declared path offends — the caller decides whether that case is reachable", () => {
    // Not vacuous-by-design: `flume check` refuses to call this with zero
    // consumers precisely because the answer here is "everything offends"
    // (tests/cliVerbs.test.ts, the no-fanout-phase case), and this is the
    // behavior that refusal exists to avoid.
    expect(
      queueFenceViolations([declaring("ANY", ["src/a.ts"])], []),
    ).toEqual([{ tag: "ANY", offending: ["src/a.ts"] }]);
    // An entry declaring nothing offends nothing, fence or no fence.
    expect(queueFenceViolations([entry("BARE")], [])).toEqual([]);
  });

  it("an empty queue yields no violations against a real fence", () => {
    expect(queueFenceViolations([], [consumer(["src/**"])])).toEqual([]);
  });
});

// Coverage gap (PATHS-MATCHESANY-SINGLE-STAR-UNTESTED, per spec/pending.md
// "The entry-scoped write guard is opt-in, and off by default": "`*` and `**`
// the only wildcards"). Every existing matchesAny caller (builtinGates.test.ts,
// Prompt.test.ts) exercises only `**`, so the single-segment `*` boundary —
// `[^/]*`, not `.*` — had zero coverage anywhere in the suite.
describe("matchesAny — single-`*` is segment-bound, unlike `**`", () => {
  it("a bare `*` matches a file within the same path segment", () => {
    expect(matchesAny("src/a.ts", ["src/*.ts"])).toBe(true);
  });

  it("a bare `*` does not cross a `/` into a deeper segment", () => {
    expect(matchesAny("src/sub/a.ts", ["src/*.ts"])).toBe(false);
  });

  it("`**` crosses `/` where a bare `*` would not, given the same path", () => {
    expect(matchesAny("src/sub/a.ts", ["src/**.ts"])).toBe(true);
  });

  it("a bare `*` still matches the zero-deeper-segment case `**` also matches", () => {
    expect(matchesAny("src/a.ts", ["src/**.ts"])).toBe(true);
  });
});

// MATCHESANY-QUESTION-MARK-UNESCAPED, per spec/pending.md "The entry-scoped
// write guard is opt-in, and off by default": "regex specials escaped, `*`
// and `**` the only wildcards, so a declared literal path matches only
// itself". `?` was missing from `globToRegex`'s escape class, so it kept its
// regex meaning — its preceding character went optional — and one fence both
// refused its own declared path and admitted an undeclared neighbor. The
// class is hand-kept, so the pin below drives every ASCII punctuation
// character except the wildcard through the real matcher rather than
// re-listing the class the fix edited: a member silently dropped from it
// fails here whichever member it is.
describe("matchesAny — a declared literal path matches only itself", () => {
  it("a declared literal path containing `?` matches itself", () => {
    expect(matchesAny("docs/faq?.md", ["docs/faq?.md"])).toBe(true);
    expect(matchesAny("src/a?b.ts", ["src/a?b.ts"])).toBe(true);
  });

  it("a declared literal path containing `?` does not admit the path its preceding character dropped", () => {
    expect(matchesAny("docs/fa.md", ["docs/faq?.md"])).toBe(false);
    expect(matchesAny("src/ab.ts", ["src/a?b.ts"])).toBe(false);
  });

  // The reach: the same matcher decides the queue pre-check, the write
  // guard, and ship detection. An entry declaring a `?` path used to be
  // reported as offending against a fence that names that very path.
  it("the queue fence admits an entry whose declared path carries a `?`", () => {
    const withQuestion: PendingEntry = {
      tag: "QUESTION",
      summary: "test entry",
      per: { path: "spec/pending.md", section: "The pending queue" },
      gate: { kind: "open" },
      dependsOnForks: [],
      kind: "work",
      files: {
        new: [],
        edit: [{ path: "docs/faq?.md", description: "edit" }],
        retire: [],
      },
      acceptance: "green",
    };

    expect(
      queueFenceViolations([withQuestion], [{ writablePaths: ["docs/faq?.md"] }]),
    ).toEqual([]);
    expect(
      queueFenceViolations([withQuestion], [{ writablePaths: ["docs/fa.md"] }]),
    ).toEqual([{ tag: "QUESTION", offending: ["docs/faq?.md"] }]);
  });

  it("every regex metacharacter globToRegex escapes leaves a declared literal path matching only itself", () => {
    // Every ASCII punctuation character except `*`, the one wildcard. A
    // superset of the escape class by construction, so the class cannot lose
    // a member without this going red.
    const specials = [...`!"#$%&'()+,-./:;<=>?@[\\]^_\`{|}~`];
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): an empty character set would assert nothing and still
    // pass.
    expect(specials).toHaveLength(31);
    expect(specials).not.toContain("*");

    for (const c of specials) {
      const declared = `src/a${c}b.ts`;
      expect(matchesAny(declared, [declared]), `'${c}' in a declared path no longer matches itself`).toBe(true);
      // The near misses each metacharacter would admit if it kept its regex
      // meaning: `?` drops the preceding character, `+`/`*` repeat it, `.`
      // and a character class stand in for any other.
      for (const other of ["src/ab.ts", "src/b.ts", "src/aab.ts", "src/aXb.ts", "src/aXXb.ts"]) {
        expect(matchesAny(other, [declared]), `'${c}' in a declared path admits '${other}'`).toBe(false);
      }
    }
  });

  // GLOBTOREGEX-NO-SENTINEL-ROUNDTRIP, per .claude/rules/engineering.md "The
  // fix lands at the mechanism". The per-character pin above cannot see a
  // multi-character hole: `globToRegex` used to stage `**` through a
  // `::DOUBLESTAR::` literal and re-scan for it, so a declared path carrying
  // that text compiled to `.*` — a wildcard the glob never spelled, admitting
  // every path through the write guard, the queue fence and ship detection
  // alike. The compiler is now one pass and reads nothing it emits; these
  // cases pin the retired sentinel text as the literal it always should have
  // been, and stand as the regression case for any successor marker.
  it("a declared path containing the glob compiler's `**` placeholder text matches only itself", () => {
    expect(matchesAny("::DOUBLESTAR::", ["::DOUBLESTAR::"])).toBe(true);
    expect(matchesAny("src/secret.ts", ["::DOUBLESTAR::"])).toBe(false);
    expect(matchesAny("docs/::DOUBLESTAR::.md", ["docs/::DOUBLESTAR::.md"])).toBe(
      true,
    );
    expect(matchesAny("docs/anything-else.md", ["docs/::DOUBLESTAR::.md"])).toBe(
      false,
    );
  });

  // The reach: one matcher decides the queue pre-check, the write guard and
  // ship detection, so a fence line carrying the placeholder text used to
  // admit every path at all three.
  it("a fence line carrying the compiler's placeholder text admits only the path it spells", () => {
    function entryDeclaring(tag: string, path: string): PendingEntry {
      return {
        tag,
        summary: "test entry",
        per: { path: "spec/pending.md", section: "The pending queue" },
        gate: { kind: "open" },
        dependsOnForks: [],
        kind: "work",
        files: { new: [], edit: [{ path, description: "edit" }], retire: [] },
        acceptance: "green",
      };
    }

    const fence = [{ writablePaths: ["docs/::DOUBLESTAR::.md"] }];
    expect(
      queueFenceViolations(
        [entryDeclaring("SENTINEL", "docs/::DOUBLESTAR::.md")],
        fence,
      ),
    ).toEqual([]);
    expect(
      queueFenceViolations(
        [entryDeclaring("UNDECLARED", "docs/unrelated.md")],
        fence,
      ),
    ).toEqual([{ tag: "UNDECLARED", offending: ["docs/unrelated.md"] }]);
  });

  // The wildcards the compiler does still spell, unchanged by the one-pass
  // rewrite — the pass is only correct if `**` and `*` keep their meanings
  // beside literal text that resembles a marker.
  it("a glob mixing real wildcards with placeholder-shaped literal text keeps both readings", () => {
    expect(matchesAny("docs/::DOUBLESTAR::/deep/a.md", ["docs/::DOUBLESTAR::/**.md"])).toBe(true);
    expect(matchesAny("docs/elsewhere/deep/a.md", ["docs/::DOUBLESTAR::/**.md"])).toBe(false);
    expect(matchesAny("docs/::DOUBLESTAR::/a.md", ["docs/::DOUBLESTAR::/*.md"])).toBe(true);
    expect(matchesAny("docs/::DOUBLESTAR::/deep/a.md", ["docs/::DOUBLESTAR::/*.md"])).toBe(false);
  });
});

// The dialect's own home (per spec/pending.md "The entry-scoped write guard
// is opt-in, and off by default": "a glob that opens with `!`, or holds a
// `{…,…}` alternation, means a negation or a set in most dialects and a
// literal in this one"). The pin below is the premise the load-time refusal
// rests on — the matcher really does read both forms as literals — so the
// refusal and what makes it necessary are asserted over the same matcher
// rather than against a remembered reading of it.
describe("foreignGlobForm — the two spellings a fence may not carry", () => {
  it("matchesAny treats * and ** as the only wildcards and a declared literal path matches only itself", () => {
    // The two wildcards, each in its own reach.
    expect(matchesAny("src/a.ts", ["src/*.ts"])).toBe(true);
    expect(matchesAny("src/deep/a.ts", ["src/*.ts"])).toBe(false);
    expect(matchesAny("src/deep/a.ts", ["src/**.ts"])).toBe(true);

    // And every other glob operator as a literal — the two forms the load
    // refuses included, which is why it refuses them. A leading `!` matches
    // only a path whose first character is `!`, and never the negation's
    // intended complement.
    expect(matchesAny("!src/vendor/a.ts", ["!src/vendor/**"])).toBe(true);
    expect(matchesAny("src/vendor/a.ts", ["!src/vendor/**"])).toBe(false);
    expect(matchesAny("src/a.ts", ["!src/vendor/**"])).toBe(false);

    // A brace alternation matches the braces, never either branch.
    expect(matchesAny("docs/{a,b}.md", ["docs/{a,b}.md"])).toBe(true);
    expect(matchesAny("docs/a.md", ["docs/{a,b}.md"])).toBe(false);
    expect(matchesAny("docs/b.md", ["docs/{a,b}.md"])).toBe(false);
  });

  it("reports the leading `!` and the brace alternation, each with the dialect it came from", () => {
    expect(foreignGlobForm("!src/vendor/**")?.form).toContain("`!`");
    expect(foreignGlobForm("!src/vendor/**")?.dialect).toContain("negation");
    expect(foreignGlobForm("docs/{a,b}.md")?.form).toContain("alternation");
    expect(foreignGlobForm("docs/{a,b}.md")?.dialect).toContain(
      "brace-expansion",
    );
    // Position-free: the alternation is refused wherever it sits, including
    // the first character, where the `!` arm would otherwise claim it first.
    expect(foreignGlobForm("{a,b}/**")?.form).toContain("alternation");
  });

  it("reports nothing for the globs a fence legitimately carries, so the refusal is two spellings and not a grammar", () => {
    const ordinary = [
      "src/**",
      "src/*.ts",
      "package.json",
      "tsconfig*.json",
      ".github/**",
      "docs/faq?.md",
      ".flume/plan/notes/*.md",
      // A `!` that is not the first character is a literal in the dialects
      // that spell negation too, so it is a path here and nothing is guessed
      // from it.
      "docs/wow!.md",
      // A brace pair with no comma expands to itself under brace expansion,
      // so it names a path rather than a set.
      "docs/{draft}/*.md",
    ];
    for (const glob of ordinary) {
      expect({ glob, foreign: foreignGlobForm(glob) }).toEqual({
        glob,
        foreign: undefined,
      });
    }
    // Non-vacuity for the loop above: the same list run through the refused
    // spellings does report, so a predicate that answered `undefined` for
    // everything would not pass here.
    expect(ordinary.map((g) => foreignGlobForm(`!${g}`)).every(Boolean)).toBe(
      true,
    );
  });
});

// Mechanism pin (WORKTREE-BASE-RESOLVED-ONCE, per spec/worktrees.md
// "Placement — the worktree base"): the worktree base
// used to be resolved at two independent call sites, which agreed only
// because both happened to spell the same fallback. This pins the single
// resolver's two branches, and holds the one name that leaked out of it —
// the job `.gitignore` seed's `worktrees/` line — to `STATE_ROOT_NAMES`
// rather than a hand-kept copy.
describe("worktreesBase — the one worktree-base resolution", () => {
  const saved = process.env.FLUME_WORKTREES_DIR;

  afterEach(() => {
    if (saved === undefined) delete process.env.FLUME_WORKTREES_DIR;
    else process.env.FLUME_WORKTREES_DIR = saved;
  });

  it("STATE_ROOT_NAMES names the worktrees dir", () => {
    delete process.env.FLUME_WORKTREES_DIR;
    expect(STATE_ROOT_NAMES.worktrees).toBe("worktrees");
    // The default base is that name joined onto the state root — the record
    // owns it, so the accessor cannot drift from the ignore seed below.
    expect(worktreesBase(join("state", "root"))).toBe(
      join("state", "root", STATE_ROOT_NAMES.worktrees),
    );
    expect(RUNTIME_IGNORES).toContain(`${STATE_ROOT_NAMES.worktrees}/`);
  });

  it("an override is resolved absolute, replacing the state-root default", () => {
    const override = join(process.cwd(), "elsewhere", "wt");
    process.env.FLUME_WORKTREES_DIR = override;
    expect(worktreesBase(join("state", "root"))).toBe(override);
  });

  it("a relative override resolves against cwd, not the state root", () => {
    process.env.FLUME_WORKTREES_DIR = join("..", "wt-base");
    expect(worktreesBase(join("state", "root"))).toBe(
      resolve(join("..", "wt-base")),
    );
  });

  it("an empty override is no override — the default stands", () => {
    // `resolve("")` is cwd, which would silently scatter worktrees across
    // the checkout. An unset-looking value reads as unset.
    process.env.FLUME_WORKTREES_DIR = "";
    expect(worktreesBase(join("state", "root"))).toBe(
      join("state", "root", STATE_ROOT_NAMES.worktrees),
    );
  });

  // The third input: `Chain.worktreesBase` already evaluated
  // (spec/worktrees.md, "Placement — the worktree base").
  // All three inputs meet at this one function, so the order they outrank
  // each other in is stated once, here, rather than at each reader.
  it("a chain-declared base replaces the state-root default", () => {
    delete process.env.FLUME_WORKTREES_DIR;
    const declared = resolve(join("elsewhere", "chain-base"));
    expect(worktreesBase(join("state", "root"), declared)).toBe(declared);
  });

  it("an operator's override outranks a chain-declared base", () => {
    const override = join(process.cwd(), "operator", "wt");
    process.env.FLUME_WORKTREES_DIR = override;
    // The env var is the host's, the chain file is the repo's: a chain
    // committed by someone else never takes placement away from the
    // operator running it.
    expect(worktreesBase(join("state", "root"), resolve("chain-base"))).toBe(
      override,
    );
  });

  it("an empty declared base is no declaration — the default stands", () => {
    delete process.env.FLUME_WORKTREES_DIR;
    expect(worktreesBase(join("state", "root"), "")).toBe(
      join("state", "root", STATE_ROOT_NAMES.worktrees),
    );
  });
});

// Mechanism pin (RUNTIME-IGNORES-NAMES-THE-TICK-ARTIFACTS, per
// .claude/rules/engineering.md "Derived state is computed, never restated
// beside its source"): the two tick-verdict filenames were module-local
// consts in `src/Dispatcher.ts`, out of reach of the one consumer that needs
// the bare name — the job `.gitignore` seed. A seed that respelled them
// would have been a rename away from ignoring nothing, so the names moved
// into `STATE_ROOT_NAMES` with the rest of the state root's layout. This
// holds them to exactly one spelling across `src/`.
describe("STATE_ROOT_NAMES owns the tick-verdict filenames", () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

  it("the tick-verdict filenames are spelled once, in STATE_ROOT_NAMES", () => {
    const names = [
      STATE_ROOT_NAMES.tickVerdict,
      STATE_ROOT_NAMES.tickVerdictsLog,
    ];
    expect(names).toEqual(["tick-verdict", "tick-verdicts.jsonl"]);

    const modules = readdirSync(SRC).filter((n) => n.endsWith(".ts"));
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a scan over no modules would report one spelling for every
    // name.
    expect(modules.length).toBeGreaterThan(1);

    for (const name of names) {
      const spellers = modules.filter((m) =>
        readFileSync(join(SRC, m), "utf8").includes(`"${name}"`),
      );
      expect(
        spellers,
        `src/: '${name}' is spelled as a string literal outside paths.ts — ` +
          "a rename there would leave the copy pointing at the old file",
      ).toEqual(["paths.ts"]);
    }

    // The accessors read the record, so a rename moves the paths with it.
    const root = join("state", "root");
    expect(tickVerdictDir(root)).toBe(join(root, STATE_ROOT_NAMES.tickVerdict));
    expect(tickVerdictPath(root, "plan")).toBe(
      join(root, STATE_ROOT_NAMES.tickVerdict, "plan.json"),
    );
    expect(tickVerdictsLogPath(root)).toBe(
      join(root, STATE_ROOT_NAMES.tickVerdictsLog),
    );
  });

  // LOOP-WAVE-VERDICT-PER-PHASE: the verdict artifact became a directory, and
  // its ignore entry has to move with it. Left spelling the old filename the
  // line matches nothing under a state root that now holds a `tick-verdict/`
  // tree, so every phase a consumer ticks leaves an untracked verdict behind
  // — and the trailing slash rides along because that is the shape its
  // directory siblings declare.
  it("the runtime ignore set names the verdict directory, not a verdict file", () => {
    expect(RUNTIME_IGNORES).toContain(`${STATE_ROOT_NAMES.tickVerdict}/`);
    // And no entry spells the artifact as a file: the shape rides the name.
    expect(RUNTIME_IGNORES).not.toContain(STATE_ROOT_NAMES.tickVerdict);
    expect(RUNTIME_IGNORES).not.toContain(
      `${STATE_ROOT_NAMES.tickVerdict}.json`,
    );
    // The history log beside it is still a file, so the slash is the
    // directory's alone rather than something every verdict entry grew.
    expect(RUNTIME_IGNORES).toContain(STATE_ROOT_NAMES.tickVerdictsLog);
  });
});

// Mechanism pin (CHAIN-MODULE-PATH-ONE-DERIVATION, per
// .claude/rules/engineering.md "The fix lands at the mechanism"): the loader
// that imports the chain and the gate that decides whether a commit touched
// it each spelled `chain.ts` themselves. The gate's copy was the silent one —
// a divergence leaves `chainLoadGate` reporting `skipped` over the very commit
// that broke the chain.
//
// The one-speller scan below reads every tree the package ships, not `src/`
// alone: the remaining speller was the adoption verb (`harness/init.ts`),
// which writes a consumer's first chain, and a verb naming a file the loader
// does not look for hands that consumer a tree the engine refuses on its
// first tick.
//
// The pin below is an agreement gate (.claude/rules/engineering.md, "A seam
// gate reads what the real writer wrote"): the real gate names the path, and
// the real loader is then driven over the file that name points at. No chain
// filename is authored by this test's hand on either side.
describe("the chain module's path has one derivation", () => {
  const PIN_CHAIN =
    `export default () => ({ chain: { phases: [{ name: "a", description: "", ` +
    `promptPath: "p.md", concurrency: "singleton", writablePaths: ["**"], ` +
    `gates: [], handoff: () => [] }], humanOnly: [] } });\n`;

  let repo: string;
  let configDir: string;

  beforeEach(async () => {
    repo = await mkTempDir("flume-chain-module-path-");
    configDir = join(repo, ".flume");
    await mkdir(configDir, { recursive: true });
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  const gateCtx = (over: Partial<GateContext>): GateContext => ({
    cwd: repo,
    checkoutRoot: repo,
    flumeDir: configDir,
    stateRootRel: ".flume",
    pendingDir: join(configDir, "plan", "pending"),
    configDir,
    repoRoot: repo,
    phaseName: "paths-pin",
    commitSha: "0".repeat(40),
    baseSha: "b".repeat(40),
    touchedPaths: [],
    log: () => {},
    ...over,
  });

  it("chainLoadGate's touched-path key names the file loadChainModule resolves from the same configDir", async () => {
    // The gate is the writer: its `skipped` reason is `<key> untouched by
    // this commit`, the only account it gives of the key it judged against.
    const skipped = await chainLoadGate.run(
      gateCtx({ commitSha: "0".repeat(40), touchedPaths: ["src/unrelated.ts"] }),
    );
    expect(skipped.ok).toBe(true);
    const key = String(skipped.skipped ?? "").split(" ")[0] ?? "";
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a key the gate never stated would make every assertion
    // below vacuous.
    expect(key).not.toBe("");
    expect(resolve(repo, key)).toBe(chainModulePath(configDir));

    // The real consumer over the file the real writer named: put a chain
    // where the gate's key points and the loader finds it there.
    await writeFile(resolve(repo, key), PIN_CHAIN, "utf8");
    const { chain } = await loadChainModule({
      repoRoot: repo,
      configDir,
      flumeDir: configDir,
    });
    expect(chain.phases.map((p) => p.name)).toEqual(["a"]);

    // And the key is the gate's trigger, not decoration: named in the
    // touched list, the gate loads instead of skipping.
    const ran = await chainLoadGate.run(
      gateCtx({ commitSha: "0".repeat(40), touchedPaths: [key] }),
    );
    expect(ran.ok).toBe(true);
    expect(ran.skipped).toBeUndefined();
  });

  it("the chain module's filename is spelled once across the trees the package ships", () => {
    expect(CHAIN_MODULE_NAME).toBe("chain.ts");

    const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
    const TREES = ["src", "harness", "examples"];
    const modules = TREES.flatMap((dir) =>
      readdirSync(join(ROOT, dir))
        .filter((name) => name.endsWith(".ts"))
        .map((name) => `${dir}/${name}`),
    );
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a scan over no modules reports one speller for every
    // name — and a tree it never opened reports one just as well, which is
    // what this title would otherwise claim over `harness/` and `examples/`.
    expect(modules.length).toBeGreaterThan(20);
    for (const dir of TREES) {
      expect(
        modules.filter((module) => module.startsWith(`${dir}/`)).length,
        `${dir}/: the scan opened none of this tree's modules`,
      ).toBeGreaterThan(0);
    }

    const spellers = modules.filter((module) =>
      readFileSync(join(ROOT, module), "utf8").includes(
        `"${CHAIN_MODULE_NAME}"`,
      ),
    );
    expect(
      spellers,
      `'${CHAIN_MODULE_NAME}' is spelled as a string literal outside ` +
        "src/paths.ts — a second spelling is how the loader, the gate and " +
        "the verb that writes a consumer's first chain come to name " +
        // Named in the message as well as compared, because chai cuts the
        // received value at 40 characters (`.claude/rules/platform-facts.md`,
        // *chai truncates an inspected value in an assertion message at 40
        // characters*) and the speller is the whole finding.
        `different files: ${spellers.join(", ")}`,
    ).toEqual(["src/paths.ts"]);
  });
});

// Mechanism pin (HARNESS-STATE-ROOT-IS-A-GIT-PATH, per
// .claude/rules/engineering.md "A fact the engine holds is reported, never
// rediscovered"): git names every path with `/`, and a value that has been
// through `join`/`relative` on win32 does not. This is the one rule that
// converts one, exported so that a consumer composing a committed path is
// reading the engine's fold rather than spelling a second. The state-root
// offset is the value that most wanted it, and the engine now applies it
// there before reporting (`computeStateRootRel`, `src/paths.ts`), so no
// consumer folds that one at all.
describe("gitPath — the one host-path-to-git-path rule", () => {
  it("the engine's path surface renders a backslash-separated relative path as a git path", () => {
    // What `relative()` answers for a nested state root on win32 — the
    // host's own dialect, which is what the reporter folds before a gate
    // ever sees it.
    expect(gitPath(String.raw`jobs\alpha\.flume`)).toBe("jobs/alpha/.flume");

    // A path already in git's alphabet is itself, so a posix host pays
    // nothing for the conversion.
    expect(gitPath("jobs/alpha/.flume")).toBe("jobs/alpha/.flume");
    expect(gitPath("pending.json")).toBe("pending.json");

    // Mixed, which is exactly what a slash-joined tail on a `relative()` head
    // produces — converted whole, never half.
    expect(gitPath(String.raw`jobs\alpha\.flume/plan/notes/TAG.md`)).toBe(
      "jobs/alpha/.flume/plan/notes/TAG.md",
    );

    // And it is the rule the engine keys its own committed paths by: a
    // nested state root's host-dialect offset, joined to the queue's default
    // relative path, is the git path a commit names.
    expect(gitPath(resolvePendingDir(String.raw`jobs\alpha\.flume`))).toBe(
      "jobs/alpha/.flume/plan/pending",
    );
  });

  it("the separator fold is spelled once, in paths.ts", () => {
    // The two forms the tree spelled it in before this rule had a home.
    const FOLDS = [String.raw`split("\\")`, String.raw`split(/[\\/]/)`];
    const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

    const modules = ["src", "harness", "examples"].flatMap((dir) =>
      readdirSync(join(ROOT, dir))
        .filter((name) => name.endsWith(".ts"))
        .map((name) => `${dir}/${name}`),
    );
    // Vacuity (.claude/rules/engineering.md, "A green verdict is proven
    // non-vacuous"): a scan over no modules would report one speller for every
    // form.
    expect(modules.length).toBeGreaterThan(20);
    // And the form under test is one the tree still contains — in its home.
    expect(readFileSync(join(ROOT, "src", "paths.ts"), "utf8")).toContain(
      FOLDS[1],
    );

    const spellers = modules.filter((module) => {
      const text = readFileSync(join(ROOT, module), "utf8");
      return FOLDS.some((fold) => text.includes(fold));
    });
    expect(
      spellers,
      "the host-path-to-git-path fold is spelled outside src/paths.ts — a " +
        "second copy is how one surface comes to key a committed path by a " +
        "separator another one does not",
    ).toEqual(["src/paths.ts"]);
  });
});

describe("oneLinePath — one reported path, one line of block text", () => {
  it("a path git can report but a line cannot hold comes back as one recoverable line", () => {
    // The ordinary path pays nothing: unchanged, and still the spelling a
    // reader can paste into a command.
    expect(oneLinePath("src/paths.ts")).toBe("src/paths.ts");
    expect(oneLinePath("docs/a b/c.md")).toBe("docs/a b/c.md");

    // The two bytes that end a line in block text. Each comes back as one
    // line — no embedded break anywhere in the answer — and decodes to the
    // path that went in, so a listing bounded by lines names the real file.
    for (const path of [
      "src/two\nlines.ts",
      "src/carriage\rreturn.ts",
      "src/both\r\nends.ts",
    ]) {
      const spelled = oneLinePath(path);
      expect(spelled).not.toMatch(/[\n\r]/);
      expect(JSON.parse(spelled)).toBe(path);
    }
  });

  it("a reported path carrying whitespace at either end comes back as one recoverable line", () => {
    // A line of block text puts no delimiter around the path it holds, so the
    // path's own edges are the delimiter — and a block writer indents and
    // strips. `indentBlock` (`src/Prompt.ts`) is the shipped one: it trims the
    // block's trailing whitespace and prefixes two spaces, so of
    // `["ok.ts", " leading.ts", "trailing .ts "]` the raw rendering reads
    // `  ok.ts` / `   leading.ts` / `  trailing .ts` — three paths, two of
    // them files the span never touched.
    const fringed = [
      " leading.ts",
      "trailing .ts ",
      "\ttab-led.ts",
      "tab-tailed.ts\t",
      " both ends.ts ",
    ];
    // Non-vacuity, and the defect in one line: every case here is a path a
    // line's edges would eat, which is what makes the spelling below a claim.
    for (const path of fringed) expect(path.trim()).not.toBe(path);

    for (const path of fringed) {
      const spelled = oneLinePath(path);
      // One line, and a line whose own edges carry no part of the path: the
      // indent cannot absorb a leading byte and a trailing strip cannot take
      // one, so the bytes come back whatever the block does to the line.
      expect(spelled).not.toMatch(/[\n\r]/);
      expect(spelled.trim()).toBe(spelled);
      expect(JSON.parse(spelled)).toBe(path);
    }

    // The interior is untouched: an ordinary path still comes back as itself,
    // the spelling a reader can paste, spaces inside it included.
    expect(oneLinePath("docs/a b/c.md")).toBe("docs/a b/c.md");
  });
});

// STATE-ROOT-REL-IS-REPORTED-IN-GITS-ALPHABET, per spec/chain.md "What a gate
// receives": the offset every `GateContext.stateRootRel`,
// `TickContext.stateRootRel` and `FlumeApiPaths.stateRootRel` carries is
// `relative()` folded through `gitPath` above, so a consumer comparing it
// against a commit's touched path re-folds nothing. Pinned beside the fold it
// is built on rather than against a dispatcher fixture: the verdict is path
// arithmetic over two roots and touches no disk.
describe("computeStateRootRel — the offset's alphabet", () => {
  const REPO = resolve("flume-offset-repo");

  it("computeStateRootRel reports a nested state root in git's alphabet, so no consumer re-folds the offset", () => {
    const repoRoot = join(REPO, "wherever");
    const nested = join(repoRoot, "jobs", "alpha", ".flume");
    // Non-vacuity: the offset under test is a multi-segment path, so the
    // separator between its segments is a real character the claim is about
    // — not a single segment where every alphabet agrees.
    expect(relative(repoRoot, nested).split(/[\\/]/)).toHaveLength(3);

    expect(computeStateRootRel(repoRoot, nested)).toBe("jobs/alpha/.flume");
  });

  it("a state-root segment carrying the host's other separator is reported folded too, so a mixed-dialect offset never reaches a gate half-converted", () => {
    // `relative` answers in the host's dialect and nothing guarantees the
    // segments it joins are free of the other one — on win32 a declared
    // `jobs/alpha` tail rides a backslash-separated head, and this is that
    // shape reachable from a posix run. The reporter folds both separators
    // (`gitPath`, `src/paths.ts`), so the value a gate compares against a
    // commit's touched path is git's alphabet whole, never half.
    const repoRoot = join(REPO, "wherever");
    const odd = join(repoRoot, String.raw`jobs\alpha`, ".flume");
    expect(relative(repoRoot, odd)).toContain("\\");

    expect(computeStateRootRel(repoRoot, odd)).toBe("jobs/alpha/.flume");
  });

  it("a relocated state root is still reported absent, not as a folded climb-out", () => {
    const outside = join(REPO, "..", "elsewhere", ".flume");
    expect(computeStateRootRel(REPO, outside)).toBeUndefined();
  });
});

// INDEX-EXPORTS-THE-GLOB-MATCHER, per spec/pending.md "What the package
// exports": `src/index.ts` and `FlumeApi` are the canonical lists and they
// carry the same values. `FlumeApi.matchesAny` is held to this function by
// tests/chain.test.ts; the entry point carried the other three path rules
// and not this one, so a chain composing a fence glob without the api
// parameter in hand had to respell the dialect it is matched in.
describe("src/index.ts — matchesAny barrel export (INDEX-EXPORTS-THE-GLOB-MATCHER)", () => {
  it("the package entry point exports the glob matcher matchesAny", () => {
    expect(indexMatchesAny).toBe(matchesAny);
    // Identity is the claim, so one probe says which dialect it is: `**`
    // crosses `/` where a bare `*` does not — the boundary a chain reaching
    // for an off-the-shelf glob library instead would get wrong.
    expect(indexMatchesAny("src/sub/a.ts", ["src/**.ts"])).toBe(true);
    expect(indexMatchesAny("src/sub/a.ts", ["src/*.ts"])).toBe(false);
  });

  it("the entry point's path rules are the same functions src/paths.ts exports, not second copies", () => {
    // The `beside` half of the claim: one set of path rules reaches a chain
    // through the entry point, so none of the five can drift from the
    // matcher the engine itself keys its fences by. Identity, not behavior —
    // the win32 fold's own body is the one thing no test here can assert
    // against (header, top of file); that a chain reaches *this* function is
    // a different claim, and the reachable one.
    expect(indexGitPath).toBe(gitPath);
    expect(indexNamespacedJoin).toBe(namespacedJoin);
    expect(indexSlugify).toBe(slugify);
    expect(indexStopFlagPath).toBe(stopFlagPath);
  });
});
