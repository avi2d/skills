import { Console, Effect, Option, Schema, type FileSystem, type Path } from "effect";
import { exitAsChild, startSession } from "./session-process";
import { codexLauncher } from "./session-wrapper";
import { MalformedRecord, type FileFailure } from "../platform/failures";
import { attempt } from "../platform/files";
import { accountConfig } from "./monitor-config";
import { replaceRecord } from "./replace-record";
import { Label, scopeKey } from "./report-data";
import { textAt } from "./read-files";
import { LaunchId, Registration, Timestamp } from "./session-data";
import { privateState } from "./state-db";

const usage = "Usage: skills session run --profile ID -- COMMAND [ARG ...]\n       skills session retire LAUNCH_ID";
const profileId = Schema.decodeEffect(Label);
const record = (file: string, value: object) => replaceRecord(file, JSON.stringify(value));
const timestamp = () => new Date().toISOString();

const keepLease = (dir: string) => Effect.forever(
  Effect.suspend(() => record(`${dir}/lease.json`, { observedAt: timestamp() })).pipe(
    Effect.catchTag("FileFailure", () => Effect.void), Effect.andThen(Effect.sleep("5 seconds")),
  ),
);

const refusal = (native: string | null) => "Skills cannot track the npm Codex launcher, because it runs Codex in a separate process. ".concat(
  native === null ? "Pass the native codex executable from the @openai/codex platform package instead." : `Pass the native executable instead: ${native}`,
);

const launch = Effect.fnUntraced(function* (profile: string, command: string, args: readonly string[]) {
  const executable = command.includes("\0") ? null : yield* Effect.sync(() => Bun.which(command));
  const wrapper = executable === null ? null : yield* codexLauncher(executable);
  if (wrapper !== null) return yield* new MalformedRecord({ message: refusal(wrapper.native) });
  const account = yield* accountConfig;
  const state = yield* privateState;
  const launchId = crypto.randomUUID().replaceAll("-", "");
  const parent = `${state}/launches`;
  const dir = `${parent}/${launchId}`;
  yield* attempt(parent, (fs) => fs.makeDirectory(parent, { recursive: true, mode: 0o700 }));
  yield* attempt(dir, (fs) => fs.makeDirectory(dir, { mode: 0o700 }));
  const key = crypto.randomUUID().concat(crypto.randomUUID()).replaceAll("-", "");
  yield* replaceRecord(`${dir}/native-key`, key);
  yield* record(`${dir}/launch.json`, { launchId, scopeId: scopeKey(account.scope), profile, startedAt: timestamp() });
  const child = yield* Effect.try({
    try: () => startSession(executable, args, dir),
    catch: () => new MalformedRecord({ message: "Skills could not start the session command." }),
  }).pipe(Effect.tapError(() => record(`${dir}/exit.json`, { observedAt: timestamp() })));
  const started = yield* Effect.gen(function* () {
    if (!(yield* Effect.promise(() => child.started))) return false;
    const stamp = yield* Effect.sync(child.stamp);
    if (stamp === null) yield* Console.error("Skills could not identify the started process.");
    else yield* replaceRecord(`${dir}/process-stamp`, stamp).pipe(
      Effect.catchTag("FileFailure", () => Console.error("Skills could not record the started process.")),
    );
    return true;
  }).pipe(Effect.ensuring(Effect.sync(child.release)));
  if (started) yield* Effect.forkScoped(keepLease(dir));
  const exit = yield* Effect.promise(() => child.finished);
  yield* record(`${dir}/exit.json`, { observedAt: timestamp() }).pipe(
    Effect.catchTag("FileFailure", () => Console.error("Skills could not record that the command ended.")),
  );
  if (exit === null) return yield* new MalformedRecord({ message: "Skills could not start the session command." });
  return exit;
});

const retire = Effect.fnUntraced(function* (id: string) {
  const launchId = yield* Schema.decodeEffect(LaunchId)(id).pipe(
    Effect.mapError(() => new MalformedRecord({ message: usage })),
  );
  const account = yield* accountConfig;
  const dir = `${yield* privateState}/launches/${launchId}`;
  const registration = yield* textAt(`${dir}/launch.json`, 4096).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Registration), { onExcessProperty: "error" })),
    Effect.mapError(() => new MalformedRecord({ message: "No launch exists for this Skills scope." })),
  );
  if (registration.launchId !== launchId || registration.scopeId !== scopeKey(account.scope)) {
    return yield* new MalformedRecord({ message: "No launch exists for this Skills scope." });
  }
  const file = `${dir}/retired.json`;
  const existing = yield* textAt(file, 4096).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Timestamp))), Effect.option,
  );
  if (Option.isNone(existing)) yield* record(file, { observedAt: timestamp() });
});

export const sessionCommand = (args: readonly string[]): Effect.Effect<void, FileFailure | MalformedRecord, FileSystem.FileSystem | Path.Path> => Effect.gen(function* () {
  const [action, flag, label, separator, command, ...rest] = args;
  if (action === "retire" && flag !== undefined && args.length === 2) return yield* retire(flag);
  if (action !== "run" || flag !== "--profile" || separator !== "--" || !command || !label) {
    return yield* new MalformedRecord({ message: usage });
  }
  const profile = yield* profileId(label).pipe(Effect.mapError(() => new MalformedRecord({ message: usage })));
  const exit = yield* Effect.scoped(launch(profile, command, rest));
  exitAsChild(exit);
});
