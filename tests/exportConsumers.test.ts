/**
 * `.claude/rules/engineering.md` *An export earns its consumer* is the ladder's
 * bottom rung for its property, and this file is the rung above it: the pin
 * that makes the absence verdict mechanical over `src/` and `harness/`.
 *
 * Two verdicts ride the one scan. *Unearned* is the rule's own: an export
 * nothing reaches and nothing references. *Unnamable* is its consumer-facing
 * half — a type the shipped signature, property and heritage positions name
 * that no entry module exports, so the hover text shows a name no `import` can
 * carry.
 *
 * Both are read off the **declaration emit** the build config produces: the
 * scan runs the real writer and walks what it wrote
 * (`.claude/rules/engineering.md`, *A seam gate reads what the real writer
 * wrote*), which is why every position below is cited at a `dist/…d.ts` line.
 * Modules stay in source coordinates, being what a reader opens.
 *
 * Each is asserted over a fixture as well as over this tree, because a pin
 * asserting an absence needs its detector shown working. The fixture arms
 * drive the scanner over a package whose residue and whose unnamable
 * types are known by construction — otherwise "none of either" is a claim no
 * failing run has ever backed. The repo arms are the pins themselves, and
 * `unnamable` splits across four of them: a top-level function's signature, a
 * reached type's member signature, a reached type's property annotation and a
 * reached declaration's heritage clause are found by different parts of the
 * walk, so each is judged under its own title.
 *
 * The scanner is the same one throughout, reading real tsconfigs and a real
 * manifest, so the fixture cannot drift into testing a second implementation
 * of the verdict.
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, expect, it } from "vitest";

import {
  formatSite,
  formatUnnamableType,
  scanExports,
  type ExportPosition,
  type ExportScan,
  type PositionKind,
  type UnnamableType,
} from "./helpers/exportGraph.ts";
import { mkTempDir } from "./helpers/fixtureRoot.ts";
import { expectNoFindings, PROGRAM_SCAN_BUDGET_MS } from "./helpers/repoProgram.ts";

/**
 * Which part of the walk a finding came from. The scan says whether the
 * position was a signature or a property; within the signatures, a member is
 * reported dotted from the type that declares it (`Chain.worktreesBase`)
 * while a top-level one carries a bare identifier, which can hold no dot. The
 * three arms below split `unnamable` on these so each judges the part its
 * title claims, rather than all three restating one array.
 */
const isTopLevelSignature = (found: UnnamableType): boolean =>
  found.kind === "signature" && !found.position.name.includes(".");
const isMemberSignature = (found: UnnamableType): boolean =>
  found.kind === "signature" && found.position.name.includes(".");
const isProperty = (found: UnnamableType): boolean => found.kind === "property";
const isHeritage = (found: UnnamableType): boolean => found.kind === "heritage";

/**
 * The reached positions of one kind. The scan reports them as one judged set
 * carrying its kind, so the vacuity guards below read the half each arm is
 * about rather than a second array the scan would have to keep agreeing with.
 */
const positionsOfKind = (
  scan: ExportScan,
  kind: PositionKind,
): readonly ExportPosition[] =>
  scan.positions.scanned.filter((position) => position.kind === kind);

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// --- the detector, over a package whose residue is known by construction ---

/**
 * A miniature package with the same shape as this one: an `exports` map naming
 * an emitted entry, a build config that emits it, and a wider config adding a
 * consumer module outside the shipped surface — this repo's `tests/` in
 * miniature.
 *
 * Its shipped exports cover every way one is earned and the one way none is.
 * `publicEntry` sits on the map; `Shipped` is off the map but reachable
 * through `publicEntry`'s signature; `testOnly` and `internal` are reached by
 * nothing and referenced only from the consumer module; `residue` is
 * referenced from nowhere outside its own module, though that module uses it
 * internally and a comment names it — the two cases a text search would call
 * a hit.
 *
 * The two types `publicEntry` names split the second verdict: `Named` is
 * re-exported by the entry module and so is nameable, `Shipped` is not and so
 * is the one finding. Reachability cannot tell them apart — both land in the
 * emitted `.d.ts` — which is the whole reason the second arm exists.
 *
 * Four more cover the member walk and its exclusions, each as a type named
 * from exactly one place. `Container.reach` is a member signature, and the
 * `Membered` it names is the second finding. `Container.held` is a property
 * position, and the `Held` it names is the third — while `Container.boxed`
 * is the same position over a `Box` the entry module re-exports, so the
 * property arm discriminates exactly as the signature arm does. `Guarded.hush`
 * is `private`, so neither the member nor the `Hushed` it names is public
 * surface at all — `Hushed` stays earned only through the consumer module,
 * which is how the arm sees the exclusion fire rather than inferring it.
 * `Box.Lid.open` is a namespace member, and the `Box.Key` it names is written
 * through the namespace, as is the `Box.Lid` that `Box.lid` holds — the
 * exclusion reads from both sides, the position's and the named type's.
 *
 * Two more cover the heritage walk, the one position a consumer reads in the
 * hover text of a type it imported and can write only by writing its own
 * `extends`. `Derived` names two bases in one clause: `Named`, which the entry
 * module re-exports, and `Heritable`, which it does not and which is the
 * finding — one clause, one verdict each way. `Implementor implements Named`
 * is the same question under the other keyword, silent for the same reason
 * `Derived extends Named` is.
 *
 * `inferredSurface` is the case a source walk cannot see at all: an entry
 * export with **no type annotation anywhere in the source**, whose whole type
 * `tsc` writes into the emit. Its two properties split the verdict the way
 * `Container`'s do — `named` holds a `Named` the entry module re-exports,
 * `seed` an `Inferred` it does not — so the arm that reads it discriminates
 * rather than flagging a position it merely reached.
 */
const FIXTURE_FILES: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({
    name: "fixture-pkg",
    exports: {
      ".": { types: "./dist/lib/index.d.ts", default: "./dist/lib/index.js" },
    },
  }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      target: "ES2023",
      module: "ESNext",
      moduleResolution: "Bundler",
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      verbatimModuleSyntax: true,
    },
    include: ["lib/**/*", "consumer/**/*"],
  }),
  "tsconfig.build.json": JSON.stringify({
    extends: "./tsconfig.json",
    compilerOptions: {
      noEmit: false,
      outDir: "./dist",
      rootDir: ".",
      declaration: true,
      allowImportingTsExtensions: false,
      rewriteRelativeImportExtensions: true,
    },
    include: ["lib/**/*"],
  }),
  "lib/index.ts": [
    `export { Implementor, inferredSurface, publicEntry } from "./surface.js";`,
    `export type { Container, Derived, Guarded } from "./surface.js";`,
    `export type { Box, Named } from "./shapes.js";`,
    ``,
  ].join("\n"),
  "lib/shapes.ts": [
    `export interface Shipped {`,
    `  readonly n: number;`,
    `}`,
    ``,
    `export interface Named {`,
    `  readonly label: string;`,
    `}`,
    ``,
    `export interface Membered {`,
    `  readonly m: number;`,
    `}`,
    ``,
    `export interface Hushed {`,
    `  readonly h: number;`,
    `}`,
    ``,
    `export interface Held {`,
    `  readonly held: number;`,
    `}`,
    ``,
    `export interface Inferred {`,
    `  readonly deep: number;`,
    `}`,
    ``,
    `export interface Box {`,
    `  readonly lid: Box.Lid;`,
    `}`,
    ``,
    `export declare namespace Box {`,
    `  export interface Lid {`,
    `    readonly open: (k: Key) => void;`,
    `  }`,
    `  export interface Key {`,
    `    readonly k: string;`,
    `  }`,
    `}`,
    ``,
    `export interface Heritable {`,
    `  readonly base: number;`,
    `}`,
    ``,
  ].join("\n"),
  "lib/surface.ts": [
    `import type {`,
    `  Box,`,
    `  Held,`,
    `  Heritable,`,
    `  Hushed,`,
    `  Inferred,`,
    `  Membered,`,
    `  Named,`,
    `  Shipped,`,
    `} from "./shapes.js";`,
    ``,
    `export const publicEntry = (s: Shipped, k: Named): number =>`,
    `  s.n + k.label.length;`,
    ``,
    `export interface Container {`,
    `  readonly reach: (m: Membered) => void;`,
    `  readonly boxed: Box;`,
    `  readonly held: Held;`,
    `}`,
    ``,
    `export class Guarded {`,
    `  private hush(h: Hushed): number {`,
    `    return h.h;`,
    `  }`,
    `}`,
    ``,
    `const seed: Inferred = { deep: 1 };`,
    `const label: Named = { label: "l" };`,
    ``,
    `// No annotation: the source says nothing about this export's type and the`,
    `// emit says all of it. A walk over source nodes finds no position here.`,
    `export const inferredSurface = { seed, named: label };`,
    ``,
    `export const testOnly = (n: number): number => n * 2;`,
    ``,
    `// Exported, used only here: the scan must read neither this module's own`,
    `// use of \`residue\` nor this mention of the name as a consumer.`,
    `export const residue = (n: number): number => n + 1;`,
    ``,
    `export const internal = (n: number): number => residue(n);`,
    ``,
    `// Two bases in one clause: one the entry module re-exports, one it does`,
    `// not. Nothing but the clause names either.`,
    `export interface Derived extends Heritable, Named {}`,
    ``,
    `// The other keyword, over a base the entry module does re-export.`,
    `export class Implementor implements Named {`,
    `  readonly label = "i";`,
    `}`,
    ``,
  ].join("\n"),
  "consumer/drive.ts": [
    // A namespace import plus property access — the reference form a named
    // import would make trivial and a text search would miss.
    `import * as surface from "../lib/surface.ts";`,
    `import type { Hushed } from "../lib/shapes.ts";`,
    ``,
    `export const drive = (): number => surface.testOnly(surface.internal(1));`,
    ``,
    `export const hush = (h: Hushed): number => h.h;`,
    ``,
  ].join("\n"),
};

let fixtureRoot = "";

beforeAll(async () => {
  fixtureRoot = await mkTempDir("flume-export-scan-");
  for (const [rel, body] of Object.entries(FIXTURE_FILES)) {
    const path = join(fixtureRoot, rel);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
});

afterAll(async () => {
  if (fixtureRoot) await rm(fixtureRoot, { recursive: true, force: true });
});

/**
 * One scan per package, shared by the arms that read it. A scan runs a whole
 * declaration emit and builds two TypeScript programs over it, so running one
 * per assertion would pay that cost six times over to reach the same six
 * verdicts.
 */
const once = (build: () => ExportScan): (() => ExportScan) => {
  let memo: ExportScan | undefined;
  return () => (memo ??= build());
};

const fixtureScan = once(() =>
  scanExports({
    root: fixtureRoot,
    buildConfig: "tsconfig.build.json",
    programConfig: "tsconfig.json",
  }),
);

const repoScan = once(() =>
  scanExports({
    root: REPO_ROOT,
    buildConfig: "tsconfig.build.json",
    programConfig: "tsconfig.json",
  }),
);

/**
 * The repository's scan is built here rather than by whichever arm reads it
 * first: under `-t` the first reader is whichever arm was selected, so a
 * budget on one arm would hold for one selection only, and the scan needs one
 * of its own ({@link PROGRAM_SCAN_BUDGET_MS}).
 */
beforeAll(() => {
  repoScan();
}, PROGRAM_SCAN_BUDGET_MS);

it("the export scan flags an export that no other module references and the exports map cannot reach", () => {
  const scan = fixtureScan();

  // Vacuity guard: the scan resolved the package's entry and judged its
  // shipped exports before any verdict is read off it. A scan that resolved no
  // entry module, or judged nothing, would report its finding for the wrong
  // reason.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(scan.scanned.map((s) => s.name).sort()).toEqual([
    "Box",
    "Container",
    "Derived",
    "Guarded",
    "Held",
    "Heritable",
    "Hushed",
    "Implementor",
    "Inferred",
    "Membered",
    "Named",
    "Shipped",
    "inferredSurface",
    "internal",
    "publicEntry",
    "residue",
    "testOnly",
  ]);

  expect(scan.findings.map(formatSite)).toEqual(["lib/surface.ts:38 residue"]);

  // Both earning arms fired, each over the exports it belongs to — so the
  // single finding above is a discrimination, not a scan that flagged
  // everything it could not classify. `Hushed` sits on the referenced side
  // and not the reachable one: a `private` member's parameter type is off the
  // emitted `.d.ts`, so the map does not reach it through `Guarded`.
  expect(scan.reachable.map((s) => s.name).sort()).toEqual([
    "Box",
    "Container",
    "Derived",
    "Guarded",
    "Held",
    "Heritable",
    "Implementor",
    "Inferred",
    "Membered",
    "Named",
    "Shipped",
    "inferredSurface",
    "publicEntry",
  ]);
  expect(scan.referenced.map((s) => s.name).sort()).toEqual([
    "Hushed",
    "internal",
    "testOnly",
  ]);
});

it("the export scan flags a signature type no entry module exports", () => {
  const scan = fixtureScan();

  // Vacuity guard: the scan judged a populated surface, and both types
  // `publicEntry` names are *reachable* — the weaker verdict cannot separate
  // them. Without this, an empty `unnamable` below could mean the signature
  // was never walked at all.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(positionsOfKind(scan, "signature").map(formatSite)).toContain(
    "dist/lib/surface.d.ts:2 publicEntry",
  );
  expect(scan.reachable.map((s) => s.name).sort()).toContain("Shipped");

  // `Named` is re-exported by `lib/index.ts` and so is absent here; `Shipped`
  // is not, and is the finding. Same signature, same reachability, opposite
  // verdicts — the arm discriminates rather than flagging what it walked.
  expect(
    scan.positions.findings.filter(isTopLevelSignature).map(formatUnnamableType),
  ).toEqual([
    "dist/lib/surface.d.ts:2 publicEntry names dist/lib/shapes.d.ts:1 Shipped",
  ]);
});

it("the export scan walks a member signature and skips a private member and a namespace member", () => {
  const scan = fixtureScan();

  // Vacuity guard: the walk reached the whole surface, and the one member it
  // is allowed to walk is in the set by name. An empty `signatures` — or one
  // holding only the top-level function — would make every exclusion below
  // read green for having walked nothing.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(positionsOfKind(scan, "signature").map(formatSite).sort()).toEqual([
    "dist/lib/surface.d.ts:2 publicEntry",
    "dist/lib/surface.d.ts:4 Container.reach",
  ]);

  // The member signature's parameter type is the finding, exactly as a
  // top-level function's would be.
  expect(
    scan.positions.findings.filter(isMemberSignature).map(formatUnnamableType),
  ).toEqual([
    "dist/lib/surface.d.ts:4 Container.reach names dist/lib/shapes.d.ts:7 Membered",
  ]);

  // Both exclusions, read off the types they would otherwise have flagged:
  // `Guarded.hush` is `private` and `Box.Lid.open` is a namespace member, so
  // neither `Hushed` nor `Key` reaches a verdict here.
  const flagged = scan.positions.findings.map((f) => f.type.name);
  expect(flagged).not.toContain("Hushed");
  expect(flagged).not.toContain("Key");
});

it("the export scan flags a property type no entry module exports", () => {
  const scan = fixtureScan();

  // Vacuity guard: the map resolved, and the walk carries every property
  // position the shipped surface has — the two on `Container` that split the
  // verdict among them. An empty `properties` would report the same empty
  // `unnamable` below for having walked nothing at all.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(positionsOfKind(scan, "property").map(formatSite).sort()).toEqual([
    "dist/lib/shapes.d.ts:14 Held.held",
    "dist/lib/shapes.d.ts:17 Inferred.deep",
    "dist/lib/shapes.d.ts:2 Shipped.n",
    "dist/lib/shapes.d.ts:20 Box.lid",
    "dist/lib/shapes.d.ts:31 Heritable.base",
    "dist/lib/shapes.d.ts:5 Named.label",
    "dist/lib/shapes.d.ts:8 Membered.m",
    "dist/lib/surface.d.ts:12 inferredSurface.seed",
    "dist/lib/surface.d.ts:13 inferredSurface.named",
    "dist/lib/surface.d.ts:5 Container.boxed",
    "dist/lib/surface.d.ts:6 Container.held",
  ]);

  // `Box` is re-exported by `lib/index.ts` and so `Container.boxed` is
  // silent; `Held` is not, and is the finding. Same container, same
  // reachability, opposite verdicts — the arm discriminates rather than
  // flagging every property it walked.
  expect(
    scan.positions.findings
      .filter(isProperty)
      .filter((f) => f.position.name.startsWith("Container."))
      .map(formatUnnamableType),
  ).toEqual([
    "dist/lib/surface.d.ts:6 Container.held names dist/lib/shapes.d.ts:13 Held",
  ]);

  // The namespace exclusion read from the named type's side rather than the
  // position's: `Box.lid` is an ordinary property of an ordinary interface,
  // and the `Box.Lid` it holds is written through the namespace.
  expect(scan.positions.findings.map((f) => f.type.name)).not.toContain("Lid");
});

it("the export scan flags an unnamable type a reached declaration names only in a heritage clause", () => {
  const scan = fixtureScan();

  // Vacuity guard: the map resolved, and the walk carries every heritage
  // position the shipped surface has — both bases of the one `extends` clause
  // and the one `implements`. An empty set would report the same single
  // finding below for having walked one base and missed the rest.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(positionsOfKind(scan, "heritage").map(formatSite).sort()).toEqual([
    // One clause, two bases: each is its own position, at the one line the
    // clause occupies.
    "dist/lib/surface.d.ts:18 Derived.<extends>",
    "dist/lib/surface.d.ts:18 Derived.<extends>",
    "dist/lib/surface.d.ts:20 Implementor.<implements>",
  ]);

  // `Heritable` is reachable — it sits in the emit, and hover text on
  // `Derived` shows its members — and is still the finding, because no entry
  // module exports a name for it. `Named`, named by the same clause, is
  // re-exported and silent, as is the base the `implements` clause names.
  expect(scan.reachable.map((s) => s.name)).toContain("Heritable");
  expect(scan.positions.findings.filter(isHeritage).map(formatUnnamableType)).toEqual([
    "dist/lib/surface.d.ts:18 Derived.<extends> names dist/lib/shapes.d.ts:30 Heritable",
  ]);
});

// --- what only the emit can see ------------------------------------------

it("the export scan carries a property position for a reached export that carries no source annotation", () => {
  const scan = repoScan();

  // Vacuity guard: the map resolved and the walk carries property positions
  // at all, so the three named below are absent-or-present on their own
  // merits rather than for a surface the scan never opened.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  const walked = new Set(positionsOfKind(scan, "property").map((site) => site.name));
  expect(walked.size).toBeGreaterThan(0);

  // Three shapes whose type exists only because `tsc` wrote it down.
  // `PendingEntryCore` and `DeclarationSchema` are `const`s the source leaves
  // to inference; `TipClaimHeldError.refPath` is a constructor parameter
  // property, which has no member declaration in the source at all. A walk
  // over source nodes reads no position from any of the three.
  for (const property of [
    "PendingEntryCore",
    "DeclarationSchema",
    "TipClaimHeldError.refPath",
  ]) {
    expect(walked).toContain(property);
  }
});

it("the export scan flags an unnamable type an export infers without a type annotation", () => {
  const scan = fixtureScan();

  // Vacuity guard: the inferred export's positions were walked, both of them,
  // so the single finding below is a discrimination between them and not the
  // one position the walk happened to reach.
  expect(scan.entryModules).toEqual(["lib/index.ts"]);
  expect(
    positionsOfKind(scan, "property")
      .filter((site) => site.name.startsWith("inferredSurface."))
      .map(formatSite)
      .sort(),
  ).toEqual([
    "dist/lib/surface.d.ts:12 inferredSurface.seed",
    "dist/lib/surface.d.ts:13 inferredSurface.named",
  ]);

  // `named` holds a `Named` the entry module re-exports and is silent;
  // `seed` holds an `Inferred` it does not, and is the finding.
  expect(
    scan.positions.findings
      .filter((f) => f.position.name.startsWith("inferredSurface."))
      .map(formatUnnamableType),
  ).toEqual([
    "dist/lib/surface.d.ts:12 inferredSurface.seed names dist/lib/shapes.d.ts:16 Inferred",
  ]);
});

// --- the pins ------------------------------------------------------------

it("every src/ and harness/ export is reached by the package exports map or referenced from another module", () => {
  const scan = repoScan();

  // Vacuity guard: both entries of this package's `exports` map folded back to
  // sources, and the judged set is populated, before the emptiness assertion.
  // A build config that stopped matching the manifest would otherwise report a
  // clean tree over zero exports.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  expect(scan.scanned.length).toBeGreaterThan(200);

  // Both arms carry weight here too: neither "everything is on the map" nor
  // "nothing is" would exercise the verdict this pin exists to hold.
  expect(scan.reachable.length).toBeGreaterThan(0);
  expect(scan.referenced.length).toBeGreaterThan(0);

  expectNoFindings(scan.findings.map(formatSite));
});

it("every type an exported function's signature names is exported from an entry module", () => {
  const scan = repoScan();

  // Vacuity guard: the map resolved to both entry modules, and the arm walked
  // a populated signature set — including the three functions whose option
  // and ref types this verdict first went red over. Asserting the walked set
  // rather than the verdict is what makes the emptiness below mean something:
  // a signature walk that stopped finding functions would report the same
  // empty `unnamable`.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  const walked = new Set(positionsOfKind(scan, "signature").map((site) => site.name));
  expect(walked.size).toBeGreaterThan(0);
  for (const fn of [
    "partitionByFileOverlap",
    "priorAttemptPath",
    "renderPrompt",
  ]) {
    expect(walked).toContain(fn);
  }

  expectNoFindings(
    scan.positions.findings.filter(isTopLevelSignature).map(formatUnnamableType),
  );
});

it("every type a member signature of a reached type names is exported from an entry module", () => {
  const scan = repoScan();

  // Vacuity guard: the map resolved to both entry modules, and the walk
  // carries member signatures — named, because a top-level-only walk reports
  // the same empty verdict below. `Chain.worktreesBase` is the callback whose
  // `FlumePaths` parameter this arm first went red over; the other two are a
  // class method and an interface method, the two member kinds the walk
  // collects differently.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  const walked = new Set(positionsOfKind(scan, "signature").map((site) => site.name));
  for (const member of [
    "Chain.worktreesBase",
    "Dispatcher.render",
    "Phase.handoff",
  ]) {
    expect(walked).toContain(member);
  }

  expectNoFindings(
    scan.positions.findings.filter(isMemberSignature).map(formatUnnamableType),
  );
});

it("every type a reached property position names is exported from an entry module", () => {
  const scan = repoScan();

  // Vacuity guard: the map resolved to both entry modules, and the walk
  // carries property positions — named, because a signature-only walk reports
  // the same empty verdict below. These three are the positions this arm
  // first went red over, one per module that had to gain an entry line.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  const walked = new Set(positionsOfKind(scan, "property").map((site) => site.name));
  for (const property of [
    "TickResult.entries",
    "FlumeApi.paths",
    "TickVerdict.gateFailures",
  ]) {
    expect(walked).toContain(property);
  }

  expectNoFindings(scan.positions.findings.filter(isProperty).map(formatUnnamableType));
});

it("every type a reached declaration's heritage clause names is exported from an entry module", () => {
  const scan = repoScan();

  // Vacuity guard: the map resolved to both entry modules, and the walk
  // carries heritage positions — named, because a walk that read members and
  // annotations alone reports the same empty verdict below. These are the
  // positions this arm first went red over, every variant of one envelope.
  expect([...scan.entryModules].sort()).toEqual([
    "harness/index.ts",
    "src/index.ts",
  ]);
  const walked = new Set(positionsOfKind(scan, "heritage").map((site) => site.name));
  for (const base of [
    "GateRevertAttempt.<extends>",
    "CleanExitAttempt.<extends>",
    "NotShippedAttempt.<extends>",
  ]) {
    expect(walked).toContain(base);
  }

  expectNoFindings(scan.positions.findings.filter(isHeritage).map(formatUnnamableType));
});
