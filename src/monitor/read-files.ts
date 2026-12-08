import { ByteSize, Effect, Option, type FileSystem } from "effect";
import type { Digest } from "effect/crypto";
import { FileFailure } from "../platform/failures";
import { attempt, entriesOf, entryAt, unlessAbsent } from "../platform/files";
import { digest } from "./manifest";

export const realPath = (path: string): Effect.Effect<Option.Option<string>, FileFailure, FileSystem.FileSystem> =>
  unlessAbsent(attempt(path, (fs) => fs.realPath(path)));

const readBytes = Effect.fnUntraced(function* (path: string, limit: number = 4 * 1024 * 1024) {
  const info = yield* attempt(path, (fs) => fs.stat(path));
  if (info.type !== "File" || info.size > ByteSize.bytes(limit)) {
    return yield* new FileFailure({ path, message: "Expected a bounded regular file." });
  }
  const bytes = yield* attempt(path, (fs) => fs.readFile(path));
  if (bytes.length > limit) return yield* new FileFailure({ path, message: "File exceeded the read limit." });
  return bytes;
});

export const textAt = (path: string, limit?: number): Effect.Effect<string, FileFailure, FileSystem.FileSystem> =>
  readBytes(path, limit).pipe(Effect.map((bytes) => new TextDecoder().decode(bytes)));

export const fileDigest = (path: string): Effect.Effect<string, FileFailure, FileSystem.FileSystem | Digest.Digest> =>
  readBytes(path).pipe(Effect.flatMap(digest));

export const treeDigests = Effect.fnUntraced(function* (
  dir: string, depth = 0,
): Effect.fn.Return<Record<string, string>, FileFailure, FileSystem.FileSystem | Digest.Digest> {
  const files = new Map<string, string>();
  if (depth > 16) return yield* new FileFailure({ path: dir, message: "Directory exceeded the depth limit." });
  for (const { name, entry } of yield* entriesOf(dir)) {
    if (name === ".DS_Store") continue;
    const path = `${dir}/${name}`;
    if (entry.kind === "directory") {
      for (const [rel, hash] of Object.entries(yield* treeDigests(path, depth + 1))) files.set(`${name}/${rel}`, hash);
    } else if (entry.kind === "file") {
      files.set(name, yield* fileDigest(path));
    } else {
      return yield* new FileFailure({ path, message: "Expected a regular file or directory." });
    }
  }
  return Object.fromEntries(files);
});

export const linkedTo = Effect.fnUntraced(function* (path: string, target: string) {
  const entry = yield* unlessAbsent(entryAt(path));
  if (Option.isNone(entry) || entry.value.kind !== "link") return false;
  return Option.exists(yield* realPath(path), (resolved) => resolved === target);
});
