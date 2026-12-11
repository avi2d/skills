import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { Config, Effect, Option, type FileSystem } from "effect";
import { Digest } from "effect/crypto";
import { FileFailure, UnloadableBundle } from "../platform/failures";
import { attempt, unlessAbsent } from "../platform/files";
import { scannerFiles } from "./secret-scanner";

// Parallel test runners share one tree, so each test process takes its own
// generated output. The preload names it; anything else is rejected.
export const DEFAULT_GENERATED_ROOT = "generated";

export const generatedRoot = (override: string | undefined): string =>
  override !== undefined && /^generated-\d+$/.test(override) ? override : DEFAULT_GENERATED_ROOT;

export const readGeneratedRoot = Config.String("SKILLS_GENERATED_ROOT").pipe(
  Config.withDefault(DEFAULT_GENERATED_ROOT),
  Config.map(generatedRoot),
  Effect.mapError((cause) => new FileFailure({ path: "$SKILLS_GENERATED_ROOT", message: cause.message })),
);

export const ENTRY = "index.ts";

export const INDEX = "dispatch.json";

export const KIT_COMMENTS = "@avi2dg/checks/scripts/comment-matchers.ts";

export const KIT_PROSE = "@avi2dg/checks/scripts/prose-matchers.ts";

export type Bundle = {
  files: Record<string, string>;
  dir: string;
  externals?: readonly string[];
  scansOutput?: true;
};

const CORE_FILES = {
  "harness/local-tests/local-tests.ts": "local-tests.ts",
  "harness/main-checkout/main-checkout.ts": "main-checkout.ts",
  "src/dispatcher/dispatch.ts": "dispatch.ts",
  "src/dispatcher/dispatch-types.ts": "dispatch-types.ts",
  "src/dispatcher/dispatch-log.ts": "dispatch-log.ts",
  "src/dispatcher/model-scope.ts": "model-scope.ts",
  "src/dispatcher/forbid.ts": "forbid.ts",
  [KIT_COMMENTS]: "comments.ts",
  [KIT_PROSE]: "prose.ts",
  "src/dispatcher/types.ts": "types.ts",
  "harness/common/glob.ts": "glob.ts",
  "harness/local-tests/project-settings.ts": "project-settings.ts",
  "harness/local-tests/package-scripts.ts": "package-scripts.ts",
  "src/dispatcher/project.ts": "project.ts",
  "src/dispatcher/repo-walk.ts": "repo-walk.ts",
  "src/dispatcher/run-state.ts": "run-state.ts",
  "src/dispatcher/read-index.ts": "read-index.ts",
  "src/dispatcher/load-receipt.ts": "load-receipt.ts",
  "src/dispatcher/process-stamp.ts": "process-stamp.ts",
  "src/dispatcher/job-queue.ts": "job-queue.ts",
  "src/dispatcher/rerun.ts": "rerun.ts",
  "src/dispatcher/rerun-mutation.ts": "rerun-mutation.ts",
  "src/dispatcher/credential-reads.ts": "credential-reads.ts",
  "src/dispatcher/agent-launch.ts": "agent-launch.ts",
  "src/dispatcher/pick-record.ts": "pick-record.ts",
  "src/dispatcher/commit-identity.ts": "commit-identity.ts",
  "src/dispatcher/shell-vars.ts": "shell-vars.ts",
  "harness/common/shell-words.ts": "shell-words.ts",
  "harness/common/shell-commands.ts": "shell-commands.ts",
  "src/dispatcher/tool-call-fired.ts": "tool-call-fired.ts",
  "src/dispatcher/requested.ts": "requested.ts",
};

const HOOK_FILES = {
  "src/dispatcher/hook-bash.ts": "hook-bash.ts",
  ...CORE_FILES,
  "src/dispatcher/hook-harness.ts": "hook-harness.ts",
  "src/dispatcher/load-hook.ts": "load-hook.ts",
  "src/dispatcher/transcript.ts": "transcript.ts",
};

export const PI_BUNDLE: Bundle = {
  dir: "pi/extension",
  files: {
    "src/dispatcher/pi-dispatcher.ts": ENTRY,
    ...CORE_FILES,
    "src/dispatcher/pi-bash.ts": "pi-bash.ts",
    "src/dispatcher/pi-support.ts": "pi-support.ts",
    "src/dispatcher/pi-placement.ts": "pi-placement.ts",
    "src/dispatcher/pi-redact.ts": "pi-redact.ts",
    "src/dispatcher/redact.ts": "redact.ts",
  },
  externals: ["@earendil-works/pi-coding-agent"],
  scansOutput: true,
};

export const CLAUDE_BUNDLE: Bundle = {
  dir: "claude-code/dispatcher",
  files: {
    "src/dispatcher/claude-dispatcher.ts": ENTRY,
    ...HOOK_FILES,
    "src/dispatcher/redact.ts": "redact.ts",
  },
  scansOutput: true,
};

export const CODEX_BUNDLE: Bundle = {
  dir: "codex/dispatcher",
  files: {
    "src/dispatcher/codex-dispatcher.ts": ENTRY,
    ...HOOK_FILES,
  },
};

function imported(source: string): string[] {
  return new Bun.Transpiler({ loader: "ts" })
    .scanImports(source)
    .filter((found) => found.kind === "import-statement" || found.kind === "dynamic-import")
    .map((found) => found.path);
}

export function runtimeImports(source: string): string[] {
  return imported(source).filter((path) => path.startsWith("."));
}

export function packageImports(source: string): string[] {
  return imported(source).filter((path) => !path.startsWith(".") && !path.startsWith("node:"));
}

type Source = { name: string; text: string; bytes: Uint8Array };

export const sourcePath = (from: string, repo: string): string =>
  from.startsWith("@") ? new URL(import.meta.resolve(from)).pathname : `${repo}${from}`;

const readSources = Effect.fnUntraced(function* (
  spec: Bundle,
  root: string,
  repo: string,
): Effect.fn.Return<Map<string, Source>, UnloadableBundle | FileFailure, FileSystem.FileSystem> {
  const sources = new Map<string, Source>();
  for (const [from, name] of Object.entries(spec.files)) {
    const path = yield* Effect.try({
      try: () => sourcePath(from, repo),
      catch: () =>
        new UnloadableBundle({
          message: `the ${root} bundle names ${from} (as ${name}), and no installed package resolves it`,
        }),
    });
    const bytes = yield* attempt(from, (fs) => fs.readFile(path)).pipe(unlessAbsent);
    if (Option.isNone(bytes)) {
      return yield* new UnloadableBundle({
        message: `the ${root} bundle names ${from} (as ${name}), and there is no such file`,
      });
    }
    sources.set(from, { name, text: new TextDecoder().decode(bytes.value), bytes: bytes.value });
  }
  return sources;
});

function unheldImport(from: string, text: string, held: ReadonlySet<string>): string | undefined {
  for (const specifier of runtimeImports(text)) {
    const segments = specifier.split("/");
    if (segments[0] !== "." || segments.includes("..")) {
      return `${from} imports ${JSON.stringify(specifier)}, which climbs out of the one directory a harness links`;
    }
    const stem = segments.slice(1).join("/");
    if (held.has(stem) || held.has(`${stem}.ts`)) continue;
    const entry = [...from.split("/").slice(0, -1), `${stem}.ts`].join("/");
    return `${from} needs ${JSON.stringify(specifier)} at runtime, and the bundle does not hold it: add ${entry} to its files`;
  }
  return undefined;
}

function unsuppliedPackage(spec: Bundle, root: string, from: string, text: string): string | undefined {
  const external = new Set(spec.externals ?? []);
  const specifier = packageImports(text).find((name) => !external.has(name));
  if (specifier === undefined) return undefined;
  return (
    `${from} imports ${JSON.stringify(specifier)} at runtime, and a linked directory has no node_modules to resolve it from: `
    + `drop it, reach it through a type-only import, or add it to the ${root} bundle's externals if its harness supplies it`
  );
}

const placeholder = '"skills:unbuilt-dispatcher"';

export const embeddedBuildOf = (bytes: Uint8Array): string | undefined =>
  /^const EXECUTING_BUILD = "([0-9a-f]{64})";$/m.exec(new TextDecoder().decode(bytes))?.[1];

const embedBuild = Effect.fnUntraced(function* (files: Map<string, Uint8Array>, root: string) {
  const entry = `${root}/${ENTRY}`;
  const bytes = files.get(entry);
  if (bytes === undefined) return;
  const source = new TextDecoder().decode(bytes);
  if (!source.includes(placeholder)) return;
  const crypto = yield* Digest.Digest;
  const members = yield* Effect.forEach([...files].toSorted(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), ([path, content]) =>
    crypto.digestHex(Digest.sha256, content).pipe(
      Effect.map((hash) => [path.slice(root.length + 1), hash]),
    ),
  );
  const encoder = new TextEncoder();
  const buildId = yield* crypto.digestHex(Digest.sha256, encoder.encode(JSON.stringify(members)));
  files.set(entry, encoder.encode(source.replace(placeholder, JSON.stringify(buildId))));
});

export const bundle = Effect.fnUntraced(function* (
  spec: Bundle,
  repo: string,
): Effect.fn.Return<Map<string, Uint8Array>, UnloadableBundle | FileFailure, FileSystem.FileSystem> {
  const root = `${yield* readGeneratedRoot}/${spec.dir}`;
  const sources = yield* readSources(spec, root, repo);
  const held = new Set([...sources.values()].map((bundled) => bundled.name));
  for (const [from, { text }] of sources) {
    const stray = unheldImport(from, text, held);
    if (stray !== undefined) return yield* new UnloadableBundle({ message: stray });
  }
  for (const [from, { text }] of sources) {
    const stray = unsuppliedPackage(spec, root, from, text);
    if (stray !== undefined) return yield* new UnloadableBundle({ message: stray });
  }

  const out = new Map<string, Uint8Array>();
  for (const { name, bytes } of sources.values()) out.set(`${root}/${name}`, bytes);
  if (spec.scansOutput) for (const [name, bytes] of yield* scannerFiles()) out.set(`${root}/${name}`, bytes);
  yield* embedBuild(out, root).pipe(Effect.provide(BunCrypto.layerDigest));
  return out;
});
