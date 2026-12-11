import { Clock, Effect, Schema, type FileSystem } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { BadArguments, FetchFailed, MalformedRecord, type FileFailure } from "../platform/failures";
import { attempt, outputOf } from "../platform/files";
import { main } from "../platform/platform";
import { pickFrom } from "./pick";
import { DispatchMap, Snapshot, type QuotaAccount } from "./schemas";

export const MAP_PATH = "library/utility/skills/dispatch-agents/dispatch-map.json";

export const NO_ROOM = 2;

const USAGE = "usage: bun run model-pick rules | bun run model-pick pick [--rule <id>] [--quota <subquo snapshot.json>]";

export type Command = { readonly kind: "rules" } | { readonly kind: "pick"; readonly rule?: string; readonly quota?: string };

export const parseCommand = (argv: readonly string[]): Effect.Effect<Command, BadArguments> => {
  const [kind, ...flags] = argv;
  if (kind === "rules" && flags.length === 0) return Effect.succeed({ kind });
  if (kind !== "pick" || flags.length % 2 !== 0) return Effect.fail(new BadArguments({ message: USAGE }));
  const names = flags.filter((_, i) => i % 2 === 0);
  const unknown = names.find((flag) => flag !== "--rule" && flag !== "--quota");
  if (unknown !== undefined) return Effect.fail(new BadArguments({ message: `unknown flag ${unknown}\n${USAGE}` }));
  const value = (flag: string) => flags[flags.lastIndexOf(flag) + 1];
  const rule = names.includes("--rule") ? value("--rule") : undefined;
  const quota = names.includes("--quota") ? value("--quota") : undefined;
  return Effect.succeed({ kind, ...(rule === undefined ? {} : { rule }), ...(quota === undefined ? {} : { quota }) });
};

const decodeMap = Schema.decodeUnknownEffect(Schema.fromJsonString(DispatchMap), { onExcessProperty: "error" });
const decodeSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(Snapshot));

const readMap = Effect.fnUntraced(function* (repo: string): Effect.fn.Return<DispatchMap, FileFailure | MalformedRecord, FileSystem.FileSystem> {
  const text = yield* attempt(MAP_PATH, (fs) => fs.readFileString(`${repo}${MAP_PATH}`));
  return yield* decodeMap(text).pipe(Effect.mapError((error) => new MalformedRecord({ message: `${MAP_PATH}: ${error.message}` })));
});

const runQuota = Effect.fnUntraced(function* (
  command: readonly [string, ...string[]],
): Effect.fn.Return<string, FetchFailed, ChildProcessSpawner.ChildProcessSpawner> {
  const [program, ...args] = command;
  const source = command.join(" ");
  const ran = yield* outputOf(ChildProcess.make(program, args)).pipe(
    Effect.mapError((error) => new FetchFailed({ message: `${source}: ${error.message}` })),
  );
  if (ran.code !== 0) return yield* new FetchFailed({ message: `${source} exited ${ran.code}: ${ran.stderr.trim()}` });
  return ran.stdout;
});

const readQuota = Effect.fnUntraced(function* (
  map: DispatchMap,
  file: string | undefined,
): Effect.fn.Return<readonly QuotaAccount[], FileFailure | FetchFailed | MalformedRecord, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> {
  const source = file ?? map.quota.command.join(" ");
  const text = file === undefined ? yield* runQuota(map.quota.command) : yield* attempt(file, (fs) => fs.readFileString(file));
  const snapshot = yield* decodeSnapshot(text).pipe(Effect.mapError((error) => new MalformedRecord({ message: `${source}: ${error.message}` })));
  return snapshot.accounts;
});

export const run = Effect.fnUntraced(function* (repo: string, command: Command) {
  const map = yield* readMap(repo);
  if (command.kind === "rules") {
    return { output: map.rules.map(({ id, when, approval }) => ({ id, when, ...(approval === undefined ? {} : { approval }) })), code: 0 };
  }
  const rule = command.rule === undefined ? undefined : map.rules.find(({ id }) => id === command.rule);
  if (command.rule !== undefined && rule === undefined) {
    return yield* new BadArguments({ message: `no rule "${command.rule}"; bun run model-pick rules lists them` });
  }
  const pick = pickFrom(map, yield* readQuota(map, command.quota), rule?.use ?? map.default, yield* Clock.currentTimeMillis);
  const approval = rule?.approval === undefined ? {} : { approval: rule.approval };
  return { output: { rule: rule?.id ?? "default", ...approval, ...pick }, code: pick.picked === null ? NO_ROOM : 0 };
});

if (import.meta.main) {
  main(Effect.gen(function* () {
    const { output, code } = yield* run(new URL("../../", import.meta.url).pathname, yield* parseCommand(process.argv.slice(2)));
    console.log(JSON.stringify(output, null, 2));
    process.exitCode = code;
  }));
}
