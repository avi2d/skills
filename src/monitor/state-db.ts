import { Database } from "bun:sqlite";
import { Effect, Option, Schema, type Scope } from "effect";
import { MalformedRecord } from "../platform/failures";
import { attempt, entryAt } from "../platform/files";
import { stateDir } from "./monitor-config";

export const sqlite = <A>(run: () => A): Effect.Effect<A, MalformedRecord> => Effect.try({
  try: run,
  catch: () => new MalformedRecord({ message: "Could not read or write Skills SQLite state." }),
});

const open = (file: string, readonly: boolean) => Effect.acquireRelease(
  sqlite(() => new Database(file, { readonly, strict: true })),
  (db) => sqlite(() => db.close()).pipe(Effect.orDie),
);

export const privateState = Effect.gen(function* () {
  const dir = yield* stateDir;
  yield* attempt(dir, (fs) => fs.makeDirectory(dir, { recursive: true, mode: 0o700 }));
  const entry = yield* entryAt(dir);
  const info = yield* attempt(dir, (fs) => fs.stat(dir));
  if (entry.kind !== "directory" || (info.mode & 0o077) !== 0 || !Option.contains(process.getuid?.())(info.uid)) {
    return yield* new MalformedRecord({ message: "Use a Skills state directory owned by you with mode 0700." });
  }
  return dir;
});

const busy = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "SQLITE_BUSY";

class SqliteBusy extends Schema.TaggedError<SqliteBusy>()("SqliteBusy", {}) {}

export const begin = Effect.fnUntraced(function* (file: string) {
  const db = yield* open(file, false);
  return yield* Effect.try({
    try: () => {
      db.run("BEGIN IMMEDIATE");
      return db;
    },
    catch: (cause) => busy(cause) ? new SqliteBusy() : new MalformedRecord({ message: "Could not lock Skills SQLite state." }),
  }).pipe(Effect.catchTag("SqliteBusy", () => Effect.succeed(null)));
});

export const openReadOnly = (file: string): Effect.Effect<Database, MalformedRecord, Scope.Scope> =>
  open(file, true).pipe(Effect.tap((db) => sqlite(() => db.run("BEGIN"))));
