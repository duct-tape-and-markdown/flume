/**
 * The host-platform swap — `process.platform` reading as a declared value for
 * the length of one case, on whatever host the suite runs on.
 *
 * `process.platform` is the only input a platform-keyed decision takes that a
 * case can supply, so a case over one drives it through this swap rather than
 * through `describe.runIf`, which skips in every run a host outside that
 * platform makes. One home for both arms: the swap redefines a property the
 * host declares non-configurable, and a copy that drops the restore leaks its
 * platform into every later case in its file
 * (`.claude/rules/engineering.md`, *A module is one job*).
 *
 * The swap reaches a decision read from `process.platform` at call time and
 * nothing a module already resolved at import — a top-level constant, or a
 * `describe.runIf` gate — so a case needing that is the lane's, not this
 * helper's.
 *
 * Not *.test.ts, so neither vitest lane collects it as a suite of its own.
 */

/** Installs `platform`, returning the restore its caller owes. */
function swapPlatform(platform: NodeJS.Platform): () => void {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: platform });
  return (): void => {
    Object.defineProperty(process, "platform", original);
  };
}

/** Runs `fn` with `process.platform` reading as `platform`, restored after. */
export async function withPlatform(
  platform: NodeJS.Platform,
  fn: () => Promise<void>,
): Promise<void> {
  const restore = swapPlatform(platform);
  try {
    await fn();
  } finally {
    restore();
  }
}

/** The same swap for a case whose subject is synchronous. */
export function withPlatformSync(
  platform: NodeJS.Platform,
  fn: () => void,
): void {
  const restore = swapPlatform(platform);
  try {
    fn();
  } finally {
    restore();
  }
}
