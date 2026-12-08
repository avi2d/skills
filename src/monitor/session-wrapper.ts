import { Effect, Option, Path, Schema, type FileSystem } from "effect";
import { attempt } from "../platform/files";
import { realPath, textAt } from "./read-files";

const ENTRY = "/node_modules/@openai/codex/bin/codex.js";
const SHIM = /^#!\/bin\/sh\n# aube-bin-shim v\d+ target=(\S+)\n/;
const CodexPackage = Schema.Struct({ name: Schema.Literal("@openai/codex"), bin: Schema.Struct({ codex: Schema.Literal("bin/codex.js") }) });
const decodePackage = Schema.decodeUnknownEffect(Schema.fromJsonString(CodexPackage));

// Holds only while it matches the platform lookup in @openai/codex's bin/codex.js.
const platformPackage = (): { readonly name: string; readonly triple: string } | null => {
  const os = process.platform === "darwin" ? "darwin" : process.platform === "linux" || process.platform === "android" ? "linux" : null;
  const cpu = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : null;
  if (os === null || cpu === null) return null;
  return { name: `@openai/codex-${os}-${process.arch}`, triple: `${cpu}-${os === "darwin" ? "apple-darwin" : "unknown-linux-musl"}` };
};

const isFile = (file: string, executable: boolean): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.option(attempt(file, (fs) => fs.stat(file))).pipe(
    Effect.map(Option.exists((info) => info.type === "File" && (!executable || (info.mode & 0o111) !== 0))),
  );

const isCodexEntry = Effect.fnUntraced(function* (file: string) {
  if (!file.endsWith(ENTRY)) return false;
  const path = yield* Path.Path;
  const manifest = path.join(path.dirname(file), "..", "package.json");
  return Option.isSome(yield* textAt(manifest, 64 * 1024).pipe(Effect.flatMap(decodePackage), Effect.option));
});

const codexEntry = Effect.fnUntraced(function* (executable: string) {
  const real = yield* realPath(executable);
  if (Option.isNone(real)) return Option.none<string>();
  if (yield* isCodexEntry(real.value)) return real;
  if (!(yield* isFile(real.value, false))) return Option.none<string>();
  const marker = SHIM.exec(yield* textAt(real.value, 4096));
  if (!marker?.[1]) return Option.none<string>();
  const path = yield* Path.Path;
  const target = yield* realPath(path.join(path.dirname(real.value), marker[1]));
  return Option.isSome(target) && (yield* isCodexEntry(target.value)) ? target : Option.none<string>();
});

const platformPackageDir = Effect.fnUntraced(function* (entry: string, name: string) {
  const path = yield* Path.Path;
  for (let dir = path.dirname(entry); path.dirname(dir) !== dir; dir = path.dirname(dir)) {
    if (path.basename(dir) === "node_modules") continue;
    const candidate = path.join(dir, "node_modules", name);
    if (yield* isFile(path.join(candidate, "package.json"), false)) return candidate;
  }
  return path.join(path.dirname(entry), "..");
});

const nativeCodex = Effect.fnUntraced(function* (entry: string) {
  const target = platformPackage();
  if (target === null) return null;
  const path = yield* Path.Path;
  const binary = path.join(yield* platformPackageDir(entry, target.name), "vendor", target.triple, "bin", "codex");
  if (!(yield* isFile(binary, true))) return null;
  return Option.getOrNull(Option.flatten(yield* Effect.option(realPath(binary))));
});

// The npm launcher runs Codex in a child process, so no hook's parent is ever the stamped launch.
export const codexLauncher = Effect.fnUntraced(function* (executable: string) {
  const entry = yield* codexEntry(executable).pipe(Effect.catchTag("FileFailure", () => Effect.succeedNone));
  if (Option.isNone(entry)) return null;
  return { native: yield* nativeCodex(entry.value) };
});
