/**
 * The `claude` provider (`src/claudeCode.ts`): the argv its options render,
 * the win32 shim retry, what an abort takes down, and the closing prose it
 * lifts out of its own transcript.
 *
 * Driven against a mocked `node:child_process` throughout — what a signal
 * aimed at a real process group reaches is `tests/processTree.test.ts`'s
 * subject. The budget flag's own argv is `tests/agentBudget.test.ts`.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({
  spawn: vi.fn(),
  execFile: vi.fn(),
}));

import { spawn } from "node:child_process";

import {
  claudeCode,
  extractFinalMessage,
  type ClaudeCodeOptions,
} from "../src/claudeCode.ts";

import { FAKE_PID, fakeChildProcess } from "./helpers/fakeAgentChild.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { withPlatform } from "./helpers/platform.ts";

const spawnMock = vi.mocked(spawn);

beforeEach(() => {
  spawnMock.mockReset();
});

/**
 * `args` with the `--settings` pair dropped.
 *
 * A default invocation carries one, and its content is the subject of the
 * two exclusion cases at the end of this block. A case about the format,
 * model or passthrough flags states the rest of the argv exactly and leaves
 * that word to them, rather than re-spelling a value derived from this
 * host's home directory.
 */
function withoutSettings(args: readonly string[]): string[] {
  const at = args.indexOf("--settings");
  if (at < 0) return [...args];
  return [...args.slice(0, at), ...args.slice(at + 2)];
}

/** The argv of one invocation of `claudeCode(opts)`, driven to its close. */
async function argvFor(
  opts: ClaudeCodeOptions,
  invocation: { cwd?: string; extraEnv?: Record<string, string> } = {},
): Promise<string[]> {
  const proc = fakeChildProcess();
  spawnMock.mockReturnValueOnce(proc as never);
  const result = claudeCode(opts).invoke({ cwd: "/tmp", prompt: "p", ...invocation });
  proc.emit("close", 0);
  await result;
  return spawnMock.mock.calls.at(-1)![1] as string[];
}

describe("claudeCode — outputFormat flags", () => {
  it("injects --output-format stream-json --verbose for stream-json", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({ outputFormat: "stream-json" }).invoke({
      cwd: "/tmp",
      prompt: "p",
    });
    proc.emit("close", 0);
    await result;

    expect(spawnMock).toHaveBeenCalledOnce();
    const [bin, args, opts] = spawnMock.mock.calls[0]!;
    expect(bin).toBe("claude");
    expect(withoutSettings(args)).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
    ]);
    expect(opts).toMatchObject({ cwd: "/tmp", stdio: ["pipe", "pipe", "pipe"] });
  });

  it("omits stream-json flags when outputFormat defaults to text", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    expect(args).not.toContain("--output-format");
    expect(args).not.toContain("stream-json");
    expect(args).not.toContain("--verbose");
    expect(withoutSettings(args)).toEqual([
      "-p",
      "--dangerously-skip-permissions",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
    ]);
  });

  it("appends extraArgs after the format flags and respects dangerouslySkipPermissions=false", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({
      outputFormat: "stream-json",
      dangerouslySkipPermissions: false,
      extraArgs: ["--model", "opus"],
    }).invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    expect(withoutSettings(args)).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--model",
      "opus",
    ]);
  });

  it("appends --model <value> to argv when model is declared", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({ model: "opus" }).invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    expect(withoutSettings(args)).toEqual([
      "-p",
      "--dangerously-skip-permissions",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--model",
      "opus",
    ]);
  });

  it("emits no --model flag when model is undeclared", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({}).invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    expect(args).not.toContain("--model");
  });

  it("the claude-code argv carries --strict-mcp-config by default", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({}).invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    expect(args).toContain("--strict-mcp-config");
  });

  // The omission is only the option's doing if the flag would otherwise be
  // there, so both legs run and the baseline is asserted first.
  it("inheritUserMcp omits --strict-mcp-config from the argv", async () => {
    expect(await argvFor({})).toContain("--strict-mcp-config");

    const inherited = await argvFor({ inheritUserMcp: true });
    expect(inherited).not.toContain("--strict-mcp-config");
    expect(withoutSettings(inherited)).toEqual([
      "-p",
      "--dangerously-skip-permissions",
      "--setting-sources",
      "project",
    ]);
  });

  it("the claude-code argv carries --setting-sources project by default", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({}).invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", 0);
    await result;

    const args = spawnMock.mock.calls[0]![1] as string[];
    const at = args.indexOf("--setting-sources");
    // The value rides as its own word, so the assertion is positional rather
    // than a membership read that `--setting-sources user` would also pass.
    // Two words, not the argv's tail: the exclusions this default also
    // carries ride behind them, and they are their own case's subject.
    expect(args.slice(at, at + 2)).toEqual(["--setting-sources", "project"]);
  });

  // Same shape as the MCP case above: the omission is only the option's doing
  // if the flag would otherwise be there, so both legs run and the baseline is
  // asserted first.
  it("inheritUserSettings omits --setting-sources from the argv", async () => {
    expect(await argvFor({})).toContain("--setting-sources");

    const inherited = await argvFor({ inheritUserSettings: true });
    expect(inherited).not.toContain("--setting-sources");
    expect(inherited).not.toContain("project");
    // The option gives up both halves of the default: the source selection
    // and the exclusions the other half of this flag's story rides on. With
    // no budget declared there is nothing left for this invocation to
    // declare as settings of its own, so the whole word goes.
    expect(inherited).not.toContain("--settings");
    expect(inherited).toEqual([
      "-p",
      "--dangerously-skip-permissions",
      "--strict-mcp-config",
    ]);
  });

  /**
   * The other half of the default, and the reason `--setting-sources project`
   * is not the whole mechanism: that flag selects settings *sources*, and the
   * provider finds the operator's memory a second way — the ancestor walk
   * that reads `<dir>/.claude/CLAUDE.md` and `<dir>/.claude/rules/*.md` as
   * project memory for every ancestor of the invocation's cwd, which is every
   * worktree under the operator's home (`userMemoryExcludes`,
   * `src/claudeCode.ts`, where the probe and the version are cited).
   *
   * Both directories are asserted, and the declared one carries the weight:
   * its value is this case's own, so the pattern cannot be read back off the
   * same host fact the adapter composed it from.
   */
  it("the settings the claude-code adapter passes exclude the operator's user memory by default", async () => {
    const args = await argvFor(
      {},
      { extraEnv: { CLAUDE_CONFIG_DIR: "/opt/operator-config" } },
    );

    const at = args.indexOf("--settings");
    expect(at).toBeGreaterThanOrEqual(0);
    const settings = JSON.parse(args[at + 1]!) as { claudeMdExcludes?: string[] };
    const excludes = settings.claudeMdExcludes;
    expect(excludes).toBeDefined();
    expect(excludes!.length).toBeGreaterThan(0);
    // The relocated directory the child's own env names, and the home
    // default the ancestor walk finds whatever that env says.
    expect(excludes).toContain("/opt/operator-config/**");
    expect(excludes).toContain(`${homedir().replaceAll("\\", "/")}/.claude/**`);
  });

  /**
   * `--settings` is one value, and a second occurrence of the flag replaces
   * the first rather than merging with it (`invocationSettings`,
   * `src/claudeCode.ts`, where that probe and its version are cited), so the
   * adapter composes its two halves or ships only one of them.
   */
  it("a declared budget and the default user-memory exclusion reach the agent as one settings value", async () => {
    const args = await argvFor({ budget: { contextWindow: 200_000 } });

    expect(args.filter((word) => word === "--settings")).toHaveLength(1);
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]!) as {
      claudeMdExcludes?: string[];
      // Spelled by hand rather than read off `HOOK_EVENT_NAME`, for the
      // reason `tests/agentBudget.test.ts` states at length: the event name
      // is the provider's, and a reader keyed off the writer's own constant
      // compares it to itself.
      hooks?: { PostToolUse?: { hooks: { command: string }[] }[] };
    };

    expect(settings.claudeMdExcludes?.length).toBeGreaterThan(0);
    const registered = (settings.hooks?.PostToolUse ?? []).flatMap((m) => m.hooks);
    expect(registered).toHaveLength(1);
    expect(registered[0]!.command).toContain("--context-window 200000");
  });

  /**
   * The capability the adapter's own budget hook was the only instance of
   * (`spec/harness.md`, *The prompts and their discipline*): a caller with a
   * check to arm declares it, and the adapter carries it onto the same word
   * — the invocation's own settings, never a file anyone maintains.
   *
   * The event here is not the budget hook's, so this case is the arm that
   * proves a declared hook reaches the word at all; the one after it is the
   * collision.
   *
   * Driven with the platform declared, because the fence a word takes is the
   * shell's and this case asserts the composed line byte for byte
   * (`withPlatform`, `tests/helpers/platform.ts`). The win32 arm of that
   * fence is `tests/shellWord.test.ts`'s subject.
   */
  it("a declared provider hook rides the invocation's own settings word", async () => {
    await withPlatform("linux", async () => {
      const args = await argvFor({
        hooks: [
          {
            event: "PostToolUse",
            matcher: "Write|Edit",
            command: ["/opt/node runtime/bin/node", "check.mjs", "--strict"],
          },
          { event: "SessionStart", command: ["echo", "armed"] },
        ],
      });

      expect(args.filter((word) => word === "--settings")).toHaveLength(1);
      const settings = JSON.parse(args[args.indexOf("--settings") + 1]!) as {
        hooks?: Record<
          string,
          { matcher?: string; hooks: { type: string; command: string }[] }[]
        >;
      };
      const armed = settings.hooks;
      expect(armed).toBeDefined();
      expect(Object.keys(armed!)).toEqual(["PostToolUse", "SessionStart"]);

      // The declared event's own group: the matcher as written, and the argv
      // as one command line whose interpreter path a space did not split into
      // two arguments (`hostShellCommand`, `src/shellWord.ts`).
      const write = armed!["PostToolUse"]!;
      expect(write).toHaveLength(1);
      expect(write[0]!.matcher).toBe("Write|Edit");
      expect(write[0]!.hooks).toEqual([
        {
          type: "command",
          command: `'/opt/node runtime/bin/node' check.mjs --strict`,
        },
      ]);

      // A declaration carrying no matcher is armed on the whole event, rather
      // than under a matcher this adapter was never given
      // (`.claude/rules/engine-boundary.md`, *Told, not inferred*).
      const session = armed!["SessionStart"]!;
      expect(session).toHaveLength(1);
      expect(session[0]).not.toHaveProperty("matcher");
      expect(session[0]!.hooks[0]!.command).toBe("echo armed");
    });
  });

  /**
   * `--settings` is one value and an event's value is one list, so the two
   * halves collide on the key as well as on the flag: a chain hook on the
   * budget hook's own event replaces it outright unless the adapter composes
   * the lists. Every phase this repo declares carries a `contextWindow`, so
   * the collision is the live arm rather than a corner.
   */
  it("a declared hook on the event the adapter's own budget hook uses is carried beside it, not in place of it", async () => {
    const args = await argvFor({
      budget: { contextWindow: 200_000 },
      hooks: [
        {
          event: "PostToolUse",
          matcher: "Write",
          command: ["/usr/bin/cap-check", "--queue"],
        },
      ],
    });

    const settings = JSON.parse(args[args.indexOf("--settings") + 1]!) as {
      hooks?: Record<
        string,
        { matcher?: string; hooks: { type: string; command: string }[] }[]
      >;
    };
    const groups = settings.hooks?.["PostToolUse"] ?? [];
    expect(groups).toHaveLength(2);
    const commands = groups.flatMap((group) => group.hooks.map((h) => h.command));
    expect(commands).toHaveLength(2);
    // Both sides survive the merge: the budget's own hook, named by the
    // window it was declared with, and the declared one.
    expect(commands.some((c) => c.includes("--context-window 200000"))).toBe(true);
    expect(commands).toContain("/usr/bin/cap-check --queue");
    expect(groups.map((group) => group.matcher)).toEqual(["*", "Write"]);
  });

  /**
   * An argv with no words renders to the empty string, which the provider
   * registers and runs as nothing while reporting as the check that was
   * declared (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  it("a declared hook with an empty command fails where the agent is built, naming its event", () => {
    expect(() =>
      claudeCode({ hooks: [{ event: "PostToolUse", command: [] }] }),
    ).toThrow(/PostToolUse.*empty command/);
  });

  /**
   * The empty string is a key no event the provider fires matches, so the
   * hook is registered, never runs, and the declaration reads as satisfied
   * (`.claude/rules/engineering.md`, *Loud or nothing*).
   */
  it("a declared hook naming no event fails where the agent is built", () => {
    expect(() => claudeCode({ hooks: [{ event: "", command: ["echo"] }] })).toThrow(
      /names no event/,
    );
  });
});

/**
 * The plugin allowlist (`spec/chain.md`, *Per-phase agent assignment*): what
 * a tick loads is the list the chain named, and every plugin the repository
 * enables beyond it is disabled by id in the settings this adapter composes.
 *
 * Driven over a real settings file on disk rather than a stubbed reader —
 * the enabled set is read off the provider's own project settings source at
 * the invocation's cwd, and the word that reaches the argv is the whole
 * claim (`.claude/rules/engineering.md`, *A seam gate reads what the real
 * writer wrote*).
 */
describe("claudeCode — the plugins allowlist", () => {
  const LSP = "typescript-lsp@claude-plugins-official";
  const MOD = "prompt-mod@some-marketplace";
  const THIRD = "reviewer@some-marketplace";

  /** A repository whose `.claude/settings.json` is this literal text. */
  async function repoWithSettings(text: string): Promise<string> {
    const root = await mkTempDir("flume-plugin-settings-");
    await mkdir(join(root, ".claude"), { recursive: true });
    await writeFile(join(root, ".claude", "settings.json"), text, "utf8");
    return root;
  }

  /**
   * A repository enabling every id in `on` and leaving every id in `off`
   * explicitly false — the two the merge treats differently, both spelled so
   * a case can assert over either.
   */
  async function repoEnabling(
    on: readonly string[],
    off: readonly string[] = [],
  ): Promise<string> {
    return repoWithSettings(
      JSON.stringify({
        enabledPlugins: Object.fromEntries([
          ...on.map((id) => [id, true]),
          ...off.map((id) => [id, false]),
        ]),
      }),
    );
  }

  /** The `enabledPlugins` map one invocation's `--settings` word carries. */
  function pluginsOf(args: readonly string[]): unknown {
    const at = args.indexOf("--settings");
    if (at < 0) return undefined;
    return (JSON.parse(args[at + 1]!) as { enabledPlugins?: unknown })
      .enabledPlugins;
  }

  it("a declared plugins list disables every plugin the repository's settings enable that it does not name", async () => {
    const cwd = await repoEnabling([LSP, MOD, THIRD]);

    // Vacuity pin: the file this invocation reads enables three, so the map
    // below is a narrowing of a populated set rather than an empty one
    // passing for a complete answer.
    expect(pluginsOf(await argvFor({}, { cwd }))).toEqual({
      [LSP]: false,
      [MOD]: false,
      [THIRD]: false,
    });

    const args = await argvFor({ plugins: [LSP] }, { cwd });
    // The two the list left out, each by name — the only spelling the
    // provider's key-by-key merge acts on — and nothing for the one it named.
    expect(pluginsOf(args)).toEqual({ [MOD]: false, [THIRD]: false });
    expect(args.filter((word) => word === "--settings")).toHaveLength(1);
  });

  it("an agent declaring no plugins disables every plugin the repository's settings enable", async () => {
    const cwd = await repoEnabling([LSP, MOD]);

    // The default is empty, not "whatever the repository enables": the
    // declaration is the whole set, so an agent that names none loads none.
    expect(pluginsOf(await argvFor({}, { cwd }))).toEqual({
      [LSP]: false,
      [MOD]: false,
    });

    // And a repository enabling nothing at all leaves the key off rather
    // than carrying an empty object — the shape that keeps an invocation
    // with nothing else to declare on a bare argv.
    const bare = await repoEnabling([]);
    expect(pluginsOf(await argvFor({}, { cwd: bare }))).toBeUndefined();
  });

  it("a plugins list never enables a plugin the repository's settings leave off", async () => {
    // `MOD` is in the list and false in the settings; `THIRD` is in the list
    // and absent from the settings entirely. Neither may appear, because the
    // only value this adapter ever writes is `false`.
    const cwd = await repoEnabling([LSP], [MOD]);
    const args = await argvFor({ plugins: [MOD, THIRD] }, { cwd });

    // Vacuity pin: the narrowing did happen — `LSP` is enabled and unlisted,
    // so the map is populated and the absences below are this claim's.
    expect(pluginsOf(args)).toEqual({ [LSP]: false });

    // And nowhere else in the word, read off the parsed object rather than
    // searched for in the rendered JSON: an absence asserted over a whole
    // blob turns on whatever else that blob quotes, where the key set is the
    // arm's own subject.
    const settings = JSON.parse(
      args[args.indexOf("--settings") + 1]!,
    ) as Record<string, unknown>;
    expect(Object.keys(settings).sort()).toEqual([
      "claudeMdExcludes",
      "enabledPlugins",
    ]);
  });

  it("a repository settings file that is present and will not parse fails the invocation", async () => {
    const cwd = await repoWithSettings('{ "enabledPlugins": ');

    // No child is queued on the mock: the refusal lands before the spawn, so
    // a queued one would be handed to the invocation below instead.
    await expect(
      claudeCode({ plugins: [LSP] }).invoke({ cwd, prompt: "p" }),
    ).rejects.toThrow(join(cwd, ".claude", "settings.json"));
    // Loudly, and before the spawn: an unreadable enabled set taken for an
    // empty one would hand the tick every plugin the file was narrowing
    // (`.claude/rules/engineering.md`, *Loud or nothing*).
    expect(spawnMock).not.toHaveBeenCalled();

    // The same file as a map of something other than flags is the same
    // unresolved input, not a set this adapter guesses at.
    const typed = await repoWithSettings('{ "enabledPlugins": { "a@b": "yes" } }');
    await expect(
      claudeCode({}).invoke({ cwd: typed, prompt: "p" }),
    ).rejects.toThrow(/enabledPlugins/);

    // And a directory with no settings file at all is the empty set, which
    // is the absence this refusal must not swallow.
    const none = await mkTempDir("flume-plugin-settings-none-");
    expect(pluginsOf(await argvFor({}, { cwd: none }))).toBeUndefined();
  });

  it("under inheritUserSettings a plugins list governs the repository's enabled set alone", async () => {
    const cwd = await repoEnabling([LSP, MOD]);
    const args = await argvFor({ inheritUserSettings: true, plugins: [LSP] }, { cwd });

    // The operator's own plugins come over with the operator's own settings,
    // so the source selection and the memory exclusions are both gone — and
    // the repository's enabled set is still narrowed to what the chain named.
    expect(args).not.toContain("--setting-sources");
    const at = args.indexOf("--settings");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(args[at + 1]!)).toEqual({
      enabledPlugins: { [MOD]: false },
    });
  });
});

/**
 * `spec/loop.md`, *The no-commit taxonomy*: the ending the adapter reports is
 * the one the host stated — never a sentinel code standing in for a signal
 * kill, which is what the preempt record downstream carries.
 */
describe("claudeCode — the ending a close reports", () => {
  it("a child that exited reports its code and no signal", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
    proc.stdout.emit("data", "done");
    proc.emit("close", 3, null);

    await expect(result).resolves.toEqual({
      exitCode: 3,
      stdout: "done",
      stderr: "",
      finalMessage: "done",
    });
  });

  it("a child a signal ended reports that signal and no code", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
    proc.stdout.emit("data", "partial");
    // Node's own shape for a posix kill: a null code beside the signal's
    // name. The `-1` that used to stand here read as an exit no host produces.
    proc.emit("close", null, "SIGKILL");

    await expect(result).resolves.toEqual({
      exitCode: null,
      signal: "SIGKILL",
      stdout: "partial",
      stderr: "",
      finalMessage: "partial",
    });
  });

  it("a close reporting neither a code nor a signal rejects rather than inventing an ending", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
    proc.emit("close", null, null);

    await expect(result).rejects.toThrow(
      /closed reporting neither an exit code nor a signal/,
    );
  });
});

describe("claudeCode — win32 .cmd shim fallback", () => {
  function enoent(): NodeJS.ErrnoException {
    return Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
  }

  it("retries exactly once with shell:true when the direct win32 spawn ENOENTs", async () => {
    await withPlatform("win32", async () => {
      const first = fakeChildProcess();
      const second = fakeChildProcess();
      spawnMock
        .mockReturnValueOnce(first as never)
        .mockReturnValueOnce(second as never);

      // `inheritUserSettings: true` with no declared budget is the one
      // shape whose argv is bare flags, and so the only one this fallback
      // can still be driven through: a default invocation carries the
      // memory exclusions as inline JSON, which the refusal case at the end
      // of this block is about.
      const result = claudeCode({ inheritUserSettings: true }).invoke({
        cwd: "C:\\wt",
        prompt: "the-prompt",
      });
      first.emit("error", enoent());
      // Real spawn failures can emit 'close' after 'error'; the abandoned
      // first proc must not settle the promise with empty output.
      first.emit("close", -1);

      second.stdout.emit("data", "shim-output");
      second.emit("close", 0);

      await expect(result).resolves.toEqual({
        exitCode: 0,
        stdout: "shim-output",
        stderr: "",
        finalMessage: "shim-output",
      });

      expect(spawnMock).toHaveBeenCalledTimes(2);
      const [, firstArgs, firstOpts] = spawnMock.mock.calls[0]!;
      const [retryBin, retryArgs, retryOpts] = spawnMock.mock.calls[1]!;
      expect("shell" in (firstOpts as Record<string, unknown>)).toBe(false);
      expect(retryBin).toBe("claude");
      expect(retryArgs).toEqual(firstArgs);
      expect(retryOpts).toMatchObject({ cwd: "C:\\wt", shell: true });
      expect(second.stdin.written.join("")).toBe("the-prompt");
    });
  });

  it("rejects without a third spawn when the shell retry also errors", async () => {
    await withPlatform("win32", async () => {
      const first = fakeChildProcess();
      const second = fakeChildProcess();
      spawnMock
        .mockReturnValueOnce(first as never)
        .mockReturnValueOnce(second as never);

      // Bare flags for the reason the case above states.
      const result = claudeCode({ inheritUserSettings: true }).invoke({
        cwd: "C:\\wt",
        prompt: "p",
      });
      first.emit("error", enoent());
      const retryErr = enoent();
      second.emit("error", retryErr);

      await expect(result).rejects.toBe(retryErr);
      expect(spawnMock).toHaveBeenCalledTimes(2);
    });
  });

  it("rejects win32 non-ENOENT spawn errors without retrying", async () => {
    await withPlatform("win32", async () => {
      const proc = fakeChildProcess();
      spawnMock.mockReturnValueOnce(proc as never);

      const result = claudeCode().invoke({ cwd: "C:\\wt", prompt: "p" });
      const eacces = Object.assign(new Error("spawn claude EACCES"), {
        code: "EACCES",
      });
      proc.emit("error", eacces);

      await expect(result).rejects.toBe(eacces);
      expect(spawnMock).toHaveBeenCalledOnce();
    });
  });

  it("rejects ENOENT unchanged on non-win32 platforms", async () => {
    await withPlatform("linux", async () => {
      const proc = fakeChildProcess();
      spawnMock.mockReturnValueOnce(proc as never);

      const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
      const err = enoent();
      proc.emit("error", err);

      await expect(result).rejects.toBe(err);
      expect(spawnMock).toHaveBeenCalledOnce();
    });
  });

  // The retry hands its whole argv to a shell that re-parses it, and whether
  // this invocation's argv survives that is the shared predicate's verdict
  // (`wordShimRetryWouldRewrite`, `src/spawnShim.ts`). A declared budget puts
  // inline JSON on the argv, whose quotes the re-parse eats, so the fallback
  // that would reach a shim is refused rather than taken over a value it
  // would rewrite (`.claude/rules/engineering.md`, *Loud or nothing*) — an
  // argv of bare flags still retries, which the cases above drive through
  // the one option shape that produces one.
  it("claudeCode refuses the win32 shell retry when a declared budget put its settings JSON on the argv", async () => {
    await withPlatform("win32", async () => {
      const first = fakeChildProcess();
      // A second child nobody should reach: without it the pre-fix tree's
      // retry spawns `undefined` and reds on a TypeError inside an 'error'
      // handler rather than on the spawn count this case is about.
      const second = fakeChildProcess();
      spawnMock
        .mockReturnValueOnce(first as never)
        .mockReturnValueOnce(second as never);

      const result = claudeCode({
        budget: { contextWindow: 200_000 },
      }).invoke({ cwd: "C:\\wt", prompt: "p" });

      // The argv the refusal is about, asserted before it fires: a build that
      // stopped putting the flag there would leave the rejection below
      // passing over an argv no shell could have damaged.
      const [, args] = spawnMock.mock.calls[0]!;
      const flag = (args as string[]).indexOf("--settings");
      expect(flag).toBeGreaterThanOrEqual(0);
      const settings = (args as string[])[flag + 1]!;
      expect(settings).toContain('"hooks"');

      const err = enoent();
      first.emit("error", err);

      expect(spawnMock).toHaveBeenCalledOnce();
      const caught = await result.catch((e: unknown) => e);
      expect(caught).toBeInstanceOf(Error);
      // The refusal names the word it would not carry, which here is the
      // settings JSON itself rather than the flag in front of it.
      expect((caught as Error).message).toContain(settings);
      // The spawn failure the caller is really looking at is still reachable.
      expect((caught as Error).cause).toBe(err);
    });
  });

  // What the memory exclusions cost on this one host: they ride on every
  // default argv, so the fallback that reaches a `.cmd` shim is refused for
  // a default agent and not only for one declaring a budget. The refusal is
  // the declared half of the trade (`userMemoryExcludes`,
  // `src/claudeCode.ts`), and the remedy is a binary node spawns directly.
  it("claudeCode refuses the win32 shell retry for a default agent, whose argv carries the memory exclusions", async () => {
    await withPlatform("win32", async () => {
      const first = fakeChildProcess();
      // A second child nobody should reach, as in the case above.
      const second = fakeChildProcess();
      spawnMock
        .mockReturnValueOnce(first as never)
        .mockReturnValueOnce(second as never);

      const result = claudeCode().invoke({ cwd: "C:\\wt", prompt: "p" });

      const [, args] = spawnMock.mock.calls[0]!;
      const flag = (args as string[]).indexOf("--settings");
      expect(flag).toBeGreaterThanOrEqual(0);
      const settings = (args as string[])[flag + 1]!;
      expect(settings).toContain('"claudeMdExcludes"');

      first.emit("error", enoent());

      expect(spawnMock).toHaveBeenCalledOnce();
      const caught = await result.catch((e: unknown) => e);
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toContain(settings);
    });
  });
});

/**
 * The abort half of the seam: an agent invocation runs in its own process
 * group and an abort takes that whole group down, settling on that group's
 * `close` rather than on the abort — and settling at once where the teardown
 * reports it reached nothing, since then no `close` is owed
 * (`AgentInvocation.signal`, `src/Agent.ts`).
 *
 * Driven against the mocked `node:child_process` like the rest of this file —
 * what a signal aimed at a real process group reaches is
 * `tests/processTree.test.ts`'s subject, and the end-to-end property both
 * halves exist for (a signalled `flume tick` releasing its claim over a dead
 * agent tree) is `tests/cliRun.test.ts`'s. Here the wiring between them is what
 * is judged: which group is signalled, and when the promise settles.
 */
describe("claudeCode — an aborted invocation takes its tree down", () => {
  /**
   * The signals `process.kill` was asked to deliver, as `<target> <signal>`
   * pairs — a negative target being the process group's, which is the whole
   * point of the spawn below. Installed per case so the engine's own
   * escalation timer can never reach a real pid.
   */
  function recordKills(): { sent: string[]; restore: () => void } {
    const sent: string[] = [];
    const original = process.kill;
    process.kill = ((pid: number, signal?: string | number): true => {
      sent.push(`${pid} ${String(signal)}`);
      return true;
    }) as typeof process.kill;
    return {
      sent,
      restore: () => {
        process.kill = original;
      },
    };
  }

  /** Let every already-queued microtask and I/O callback run. */
  function settleTurn(): Promise<void> {
    return new Promise((r) => setImmediate(r));
  }

  it("spawns the agent as its own process group leader on a host that has them", async () => {
    await withPlatform("linux", async () => {
      const proc = fakeChildProcess();
      spawnMock.mockReturnValueOnce(proc as never);

      const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
      proc.emit("close", 0);
      await result;

      const opts = spawnMock.mock.calls[0]![2] as { detached?: boolean };
      expect(opts.detached).toBe(true);
    });
  });

  it("spawns the agent exactly as spawn would on win32, which has no group to lead", async () => {
    await withPlatform("win32", async () => {
      const proc = fakeChildProcess();
      spawnMock.mockReturnValueOnce(proc as never);

      const result = claudeCode().invoke({ cwd: "C:\\wt", prompt: "p" });
      proc.emit("close", 0);
      await result;

      const opts = spawnMock.mock.calls[0]![2] as Record<string, unknown>;
      expect("detached" in opts).toBe(false);
    });
  });

  it("aborting the caller's signal SIGTERMs the agent's group, never the direct child alone", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        const result = claudeCode().invoke({
          cwd: "/tmp",
          prompt: "p",
          signal: ctrl.signal,
        });

        ctrl.abort();

        // The group, not the pid: `claude` spawns tools and MCP servers of
        // its own, and a kill aimed at the direct child reaches none of them.
        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);

        proc.emit("close", null);
        await expect(result).rejects.toMatchObject({ name: "AbortError" });
      } finally {
        kills.restore();
      }
    });
  });

  it("an agent abort whose teardown delivered its SIGTERM settles on the tree's close and never on its exit", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        let settled: unknown;
        const result = claudeCode()
          .invoke({ cwd: "/tmp", prompt: "p", signal: ctrl.signal })
          .catch((err: unknown) => {
            settled = err;
          });

        ctrl.abort();
        // Non-vacuity: this is the delivered arm, so there is an ending still
        // owed for the settlement below to wait on.
        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);
        await settleTurn();
        // The caller releases the guards over the state root the moment this
        // settles, so a settlement here would be a release over a live
        // writer — the tree has been asked to go and has not gone.
        expect(settled).toBeUndefined();

        // The direct child goes, and the invocation still does not: 'exit' is
        // that child alone, and the tools and MCP servers `claude` spawned
        // hold the pipes — and so the worktree — until 'close'.
        proc.signalCode = "SIGTERM";
        proc.emit("exit", null, "SIGTERM");
        await settleTurn();
        expect(settled).toBeUndefined();

        proc.emit("close", null, "SIGTERM");
        await result;
        expect(settled).toMatchObject({
          name: "AbortError",
          code: "ABORT_ERR",
          ending: { exitCode: null, signal: "SIGTERM" },
        });
      } finally {
        kills.restore();
      }
    });
  });

  it("an agent abort whose teardown reports no SIGTERM delivered settles rather than waiting on a close that cannot come", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        let settled: unknown;
        const result = claudeCode()
          .invoke({ cwd: "/tmp", prompt: "p", signal: ctrl.signal })
          .catch((err: unknown) => {
            settled = err;
          });

        // `claude` returned while a tool or an MCP server it spawned kept the
        // pipes open: the host has reaped the direct child, so the group's pid
        // is no longer this tree's to signal, and the 'close' the grandchild
        // holds may never come.
        proc.exitCode = 7;
        ctrl.abort();
        await settleTurn();

        // Non-vacuity, and the arm itself: the teardown delivered nothing at
        // all — the delivered arm is the case above, which settles on 'close'.
        expect(kills.sent).toEqual([]);
        // The pre-fix tree discarded the teardown's verdict and waited on
        // 'close' regardless, so the invocation settled neither way and the
        // tick hung for its whole budget on an abort it had already decided
        // (`.claude/rules/engineering.md`, *Loud or nothing*). The ending is
        // the one the host stated for the child it reaped, which nothing else
        // on this rejection path states.
        expect(settled).toMatchObject({
          name: "AbortError",
          code: "ABORT_ERR",
          ending: { exitCode: 7 },
        });
        await result;
      } finally {
        kills.restore();
      }
    });
  });

  it("an agent abort that settled over a teardown reaching nothing forwards no further output to the invocation's stream callbacks", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        const out: string[] = [];
        const err: string[] = [];
        let settled: unknown;
        const result = claudeCode()
          .invoke({
            cwd: "/tmp",
            prompt: "p",
            signal: ctrl.signal,
            onStdout: (c) => out.push(c),
            onStderr: (c) => err.push(c),
          })
          .catch((e: unknown) => {
            settled = e;
          });

        // The agent's own output, read while the invocation was still the
        // caller's: non-vacuity for the discard below, which is about what
        // stops arriving rather than about callbacks that never fired.
        proc.stdout.emit("data", "agent-out");
        proc.stderr.emit("data", "agent-err");
        expect(out).toEqual(["agent-out"]);
        expect(err).toEqual(["agent-err"]);

        // The undelivered arm: `claude` is already reaped, so the teardown
        // signals nothing and the abort settles on the spot.
        proc.exitCode = 7;
        ctrl.abort();
        await settleTurn();
        expect(kills.sent).toEqual([]);
        expect(settled).toMatchObject({ name: "AbortError", code: "ABORT_ERR" });

        // The grandchild that outlived the invocation keeps writing. On the
        // pre-fix tree every chunk of it went on reaching the callbacks of a
        // caller already told the tick aborted — the dispatcher printing an
        // orphan's bytes after the tick had been decided
        // (`.claude/rules/engineering.md`, *Loud or nothing*).
        proc.stdout.emit("data", "orphan-out");
        proc.stderr.emit("data", "orphan-err");
        expect(out).toEqual(["agent-out"]);
        expect(err).toEqual(["agent-err"]);

        // Discarded, never detached: removing the listeners would pause the
        // pipes and the orphan would wedge on a full one.
        expect(proc.stdout.listenerCount("data")).toBe(1);
        expect(proc.stderr.listenerCount("data")).toBe(1);
        await result;
      } finally {
        kills.restore();
      }
    });
  });

  it("an agent abort whose teardown delivered its SIGTERM keeps forwarding the dying tree's output until its close", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        const out: string[] = [];
        const result = claudeCode()
          .invoke({
            cwd: "/tmp",
            prompt: "p",
            signal: ctrl.signal,
            onStdout: (c) => out.push(c),
          })
          .catch(() => {});

        ctrl.abort();
        // The delivered arm, where the invocation has not settled yet: its
        // output is still this caller's until the tree's 'close' comes.
        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);
        proc.stdout.emit("data", "dying-out");
        expect(out).toEqual(["dying-out"]);

        proc.emit("close", null, "SIGTERM");
        await result;
      } finally {
        kills.restore();
      }
    });
  });

  it("escalates to SIGKILL after the caller's declared grace when the tree ignores the SIGTERM", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      vi.useFakeTimers();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        const result = claudeCode().invoke({
          cwd: "/tmp",
          prompt: "p",
          signal: ctrl.signal,
          killGraceMs: 250,
        });

        ctrl.abort();
        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);

        // The declared grace, not the engine default: a tree that swallowed
        // the SIGTERM is still there at 249ms and killed at 250.
        await vi.advanceTimersByTimeAsync(249);
        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);
        await vi.advanceTimersByTimeAsync(1);
        expect(kills.sent).toEqual([
          `-${FAKE_PID} SIGTERM`,
          `-${FAKE_PID} SIGKILL`,
        ]);

        proc.emit("close", null);
        await expect(result).rejects.toMatchObject({ name: "AbortError" });
      } finally {
        vi.useRealTimers();
        kills.restore();
      }
    });
  });

  it("aborts through the merged signal when timeoutMs rides alongside the caller's", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);
        const ctrl = new AbortController();
        const result = claudeCode().invoke({
          cwd: "/tmp",
          prompt: "p",
          signal: ctrl.signal,
          // Far enough out that only the caller's abort can be what fired.
          timeoutMs: 600_000,
        });

        ctrl.abort();

        expect(kills.sent).toEqual([`-${FAKE_PID} SIGTERM`]);
        proc.emit("close", null);
        await expect(result).rejects.toMatchObject({ name: "AbortError" });
      } finally {
        kills.restore();
      }
    });
  });

  it("refuses to spawn at all when the signal was already aborted", async () => {
    const ctrl = new AbortController();
    ctrl.abort();

    await expect(
      claudeCode().invoke({ cwd: "/tmp", prompt: "p", signal: ctrl.signal }),
    ).rejects.toMatchObject({ name: "AbortError", code: "ABORT_ERR" });
    // Spawning a tree only to signal it leaves a process the caller was
    // already told to stop.
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("wires no teardown at all when neither signal nor timeoutMs is set", async () => {
    await withPlatform("linux", async () => {
      const kills = recordKills();
      try {
        const proc = fakeChildProcess();
        spawnMock.mockReturnValueOnce(proc as never);

        const result = claudeCode().invoke({ cwd: "/tmp", prompt: "" });
        proc.emit("close", 0);
        await expect(result).resolves.toMatchObject({ exitCode: 0 });

        expect(kills.sent).toEqual([]);
        const opts = spawnMock.mock.calls[0]![2] as Record<string, unknown>;
        expect("signal" in opts).toBe(false);
      } finally {
        kills.restore();
      }
    });
  });
});

describe("extractFinalMessage — the three transcript shapes (spec/chain.md \"The agent seam\")", () => {
  function ndjson(...events: unknown[]): string {
    return events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  }

  it("lifts the terminal result event's result text under stream-json", () => {
    const stdout = ndjson(
      { type: "system", subtype: "init" },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "intermediate turn" }] },
      },
      { type: "result", subtype: "success", result: "  final answer  " },
    );
    expect(extractFinalMessage(stdout)).toBe("final answer");
  });

  it("falls back to the last assistant turn's text when the result event carries none", () => {
    const stdout = ndjson(
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "first turn" }] },
      },
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "last turn" }] },
      },
      { type: "result", subtype: "success" },
    );
    expect(extractFinalMessage(stdout)).toBe("last turn");
  });

  it("returns raw stdout trimmed for a plain-text agent (no stream-json events)", () => {
    expect(extractFinalMessage("  plain prose, no NDJSON here\n")).toBe(
      "plain prose, no NDJSON here",
    );
  });

  it("falls back to the raw transcript trimmed when stream-json parsed but no event carried text", () => {
    const stdout = ndjson(
      { type: "system", subtype: "init" },
      { type: "result", subtype: "success" },
    );
    expect(extractFinalMessage(stdout)).toBe(stdout.trim());
  });
});

describe("claudeCode — sets AgentResult.finalMessage from the captured stdout", () => {
  it("extracts the stream-json result text when outputFormat is stream-json", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode({ outputFormat: "stream-json" }).invoke({
      cwd: "/tmp",
      prompt: "p",
    });
    proc.stdout.emit(
      "data",
      JSON.stringify({ type: "result", subtype: "success", result: "done." }) +
        "\n",
    );
    proc.emit("close", 0);

    await expect(result).resolves.toMatchObject({ finalMessage: "done." });
  });

  it("uses raw stdout as finalMessage for the default plain-text format", async () => {
    const proc = fakeChildProcess();
    spawnMock.mockReturnValueOnce(proc as never);

    const result = claudeCode().invoke({ cwd: "/tmp", prompt: "p" });
    proc.stdout.emit("data", "plain closing prose\n");
    proc.emit("close", 0);

    await expect(result).resolves.toMatchObject({
      finalMessage: "plain closing prose",
    });
  });
});
