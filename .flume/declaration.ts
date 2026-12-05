/**
 * This repository's harness declaration (`spec/harness.md`, *What a consumer
 * declares*). Flume is the harness package's reference consumer: everything
 * the package owns — the slices, the prompts, the entry extension, the
 * judges, the discipline gates, the records, the plan state, the default
 * handoff — comes from `harness/`; this file states only the environment.
 */

import { vitestRunner, type DeclarationInput } from "../harness/index.ts";

export const declaration: DeclarationInput = {
  // Where a `per` cite may point: the engine contract, the rule pages (the
  // engineering rule carries each standard whole), and the platform-facts
  // playbook's topics temper projects under .claude/skills/.
  specLocus: [
    "spec/**",
    ".claude/rules/**",
    ".claude/skills/platform-facts/*.md",
  ],

  fence: {
    // Build's writable paths. Plan slices write only the package's own plan
    // artifacts here, so no slice fence is declared.
    build: [
      "src/**",
      "harness/**",
      "bin/**",
      "examples/**",
      "docs/**",
      "scripts/**",
      "tests/**",

      "package.json",
      "pnpm-lock.yaml",

      "tsconfig*.json",
      "vitest.config.*",
      "*.config.ts",
      "*.config.js",
      "*.config.mjs",
      "*.config.cjs",
      ".prettierrc",
      ".prettierrc.*",

      ".gitignore",
      ".editorconfig",
      ".nvmrc",
      ".node-version",
      ".npmrc",
      ".env.example",

      "CHANGELOG.md",
      "README.md",
      "LICENSE",
      "LICENSE.*",
      "CONTRIBUTING.md",
      "CODE_OF_CONDUCT.md",
      "SECURITY.md",
      "AUTHORS.md",

      ".github/**",

      // The declaration itself, so build can edit what it states under the
      // schema the run already holds; a schema change this chain must adopt
      // lands in two steps — the ship, then the adoption after the
      // supervisor restarts on it (spec/harness.md, the `fence` row).
      ".flume/declaration.ts",
    ],
  },

  // The phase fence is the whole fence; an entry's `files` is a prediction
  // the partitioner reads, never an allowance (spec/pending.md).
  scopeWritesToEntry: false,

  runner: vitestRunner({
    // The two lanes vitest.config.ts collects, each named as its own
    // `--mode` spells it: the default run is the fast lane the judge runs,
    // and `--mode integration` is the one it does not (spec/worktrees.md,
    // *The default test lane must stay fast*). Neither states what it holds —
    // the runner asks vitest, and what the fast lane leaves out is rendered
    // into plan's named-line hints, so plan is told at authorship which files
    // no judge reaches — informed, never refused for a prediction.
    lanes: [
      { name: "default", runs: true },
      { name: "integration", runs: false },
    ],
  }),

  // The typecheck at both gate points, from the package registry. The
  // package's discipline gates always run first; its judge runs after these
  // at the same `when`, so the seconds-long typecheck reports before the
  // minutes-long suite (spec/harness.md, *What a consumer declares*).
  gates: {
    build: [
      { kind: "registry", name: "tsc", when: "afterCommit" },
      { kind: "registry", name: "tsc", when: "afterMerge" },
    ],
  },

  // The window is the provider's fact (platform docs, *Context window sizes
  // by model*): claude-opus-5 holds 1M by default. The budget line reports
  // context against it; today's heaviest tick peaked at 225k.
  // Every phase keeps the TypeScript language server: code-navigation.md
  // makes LSP the first instrument, and an absence verdict needs its
  // references (posture-sweep.md). A tick loads no plugin this list leaves
  // out (spec/chain.md, *Per-phase agent assignment*), and that every
  // phase's list is the set .claude/settings.json enables is pinned in
  // tests/chain.test.ts.
  agents: {
    "plan-inbox": { model: "claude-opus-5", contextWindow: 1_000_000, extraArgs: ["--exclude-dynamic-system-prompt-sections"], plugins: ["typescript-lsp@claude-plugins-official"] },
    "plan-derive": { model: "claude-opus-5", contextWindow: 1_000_000, extraArgs: ["--exclude-dynamic-system-prompt-sections"], plugins: ["typescript-lsp@claude-plugins-official"] },
    "plan-sweep": { model: "claude-opus-5", contextWindow: 1_000_000, extraArgs: ["--exclude-dynamic-system-prompt-sections"], plugins: ["typescript-lsp@claude-plugins-official"] },
    build: { model: "claude-opus-5", contextWindow: 1_000_000, extraArgs: ["--exclude-dynamic-system-prompt-sections"], plugins: ["typescript-lsp@claude-plugins-official"] },
  },

  // Two entries per wave and two phase ticks at once: three agents at most,
  // beside one judge suite, since the ship lock runs suites one at a time
  // (spec/loop.md, *The ship lock and the worktree lock — sibling ticks take
  // turns at git*). What that costs at the peak is the table in
  // docs/CHAIN-AUTHORING.md, *What a wave costs in memory*; this host also
  // runs another project's loop. Raise either only when that other load is
  // gone and a wave's wall clock is what hurts. Every other supervisor knob
  // is the engine's default.
  supervisor: { maxParallel: 2, maxTicks: 2 },

  // A pointer at the platform-facts playbook, rendered ahead of every tool
  // call. The path-scoped rule (.claude/rules/platform-facts.md) reaches a
  // tick only after its first touch of the area, and asks for a decision
  // before it.
  slots: {
    domain:
      "This repository ships a `platform-facts` skill: one topic per toolchain or host-OS fact (git, node, pnpm, npm, tsx, vitest, Windows) it has paid to learn. Invoke it before writing code that spawns a process, composes or compares a path, provisions a worktree, or parses a tool's output.",
  },

  // Every provisioned worktree gets the engine's own lockfile-aware install
  // at its root, singleton and fanout alike. `.temper` holds the binary every
  // temper hook in .claude/settings.json runs (`./.temper/node_modules/.bin/temper`);
  // without it each tick's guard fails `command -v` and blocks every Edit/Write.
  setup: { directories: [".", ".temper"] },

  // The CI lanes the inbox slice reads as findings sources (spec/harness.md,
  // *CI lanes as a findings source*). The Windows job's failing titles are
  // how win32 support stays real (spec/cli.md, *win32 is a supported host*);
  // the POSIX job carries the integration lane and the publish-acceptance
  // steps, which no tick runs and nothing else reads.
  // The friction channel, so the reference consumer runs the one findings
  // source the package reads that fixtures alone had exercised: revert notes
  // and the teardown harvest land here, and the inbox slice drains them
  // (spec/harness.md, *Declared findings sources*).
  friction: "friction",
  ci: [
    {
      name: "windows",
      workflow: "ci.yml",
      job: "windows",
      // vitest prints one line per failing case; the capture is the title.
      // `posix` declares no reader: its job also runs steps that fail without
      // a title, and an empty set over a real red would read as drained.
      titles: /^\s*FAIL\s+\S+ > (.+)$/gm,
    },
    { name: "posix", workflow: "ci.yml", job: "ci" },
  ],

  slices: {
    enabled: ["plan-inbox", "plan-derive", "plan-sweep"],
    sweep: {
      domain: ["src/**", "harness/**", "bin/**", "examples/**", "scripts/**"],
      // The engineering rule, which carries each standard whole, and the
      // boundary rule.
      posturePages: [
        ".claude/rules/engineering.md",
        ".claude/rules/engine-boundary.md",
      ],
    },
  },
};

// The package reads a committed declaration through its default export, the
// shape `flume-harness init` writes (spec/harness.md, *What a consumer
// declares*): the rails gate loads this file as the commit left it and holds
// the tick to the fence, gates and agents it ran under. The named export is
// what chain.ts beside it imports.
export default declaration;
