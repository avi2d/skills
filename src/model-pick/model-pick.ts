import { Clock, Effect, Path, Predicate, Schema, type FileSystem } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import { BadArguments, FetchFailed, MalformedRecord, type FileFailure } from "../platform/failures";
import { attempt, outputOf } from "../platform/files";
import { main } from "../platform/platform";
import { pickFrom } from "./pick";
import { recordJson, recordPath } from "../dispatcher/pick-record";
import { chooseRule, jevClassify, type Classify } from "./rule-choice";
import { DEFAULT_RULE, DispatchMap, Snapshot, type QuotaAccount } from "./schemas";

export const MAP_PATH = "library/utility/skills/dispatch-agents/dispatch-map.json";

export const NO_ROOM = 2;
export const NEEDS_AGENT = 3;

const USAGE = "usage: bun run model-pick rules | bun run model-pick pick [--rule <id> | --task <text>] [--quota <subquo snapshot.json>] [--for-brief <brief>]";

type Select = { readonly by: "default" } | { readonly by: "rule"; readonly rule: string } | { readonly by: "task"; readonly task: string };

export type Command = { readonly kind: "rules" } | { readonly kind: "pick"; readonly select: Select; readonly quota?: string; readonly recordFor?: string };

export const parseCommand = (argv: readonly string[]): Effect.Effect<Command, BadArguments> => {
  const [kind, ...flags] = argv;
  if (kind === "rules" && flags.length === 0) return Effect.succeed({ kind });
  if (kind !== "pick" || flags.length % 2 !== 0) return Effect.fail(new BadArguments({ message: USAGE }));
  const names = flags.filter((_, i) => i % 2 === 0);
  const unknown = names.find((flag) => flag !== "--rule" && flag !== "--task" && flag !== "--quota" && flag !== "--for-brief");
  if (unknown !== undefined) return Effect.fail(new BadArguments({ message: `unknown flag ${unknown}\n${USAGE}` }));
  const value = (flag: string) => (names.includes(flag) ? flags[flags.lastIndexOf(flag) + 1] : undefined);
  const [rule, task, quota, recordFor] = [value("--rule"), value("--task"), value("--quota"), value("--for-brief")];
  if (rule !== undefined && task !== undefined) return Effect.fail(new BadArguments({ message: `--rule and --task each choose the rule; give one\n${USAGE}` }));
  const select: Select = rule !== undefined ? { by: "rule", rule } : task !== undefined ? { by: "task", task } : { by: "default" };
  return Effect.succeed({ kind, select, ...(quota === undefined ? {} : { quota }), ...(recordFor === undefined ? {} : { recordFor }) });
};

const decodeMap = Schema.decodeUnknownEffect(Schema.fromJsonString(DispatchMap), { onExcessProperty: "error" });
const decodeSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(Snapshot));

const readMap = Effect.fnUntraced(function* (repo: string): Effect.fn.Return<DispatchMap, FileFailure | MalformedRecord, FileSystem.FileSystem | Path.Path> {
  const mapFile = (yield* Path.Path).join(repo, MAP_PATH);
  const text = yield* attempt(MAP_PATH, (fs) => fs.readFileString(mapFile));
  return yield* decodeMap(text).pipe(Effect.mapError((error) => new MalformedRecord({ message: `${MAP_PATH}: ${error.message}` })));
});

const runQuota = Effect.fnUntraced(function* (
  command: readonly [string, ...string[]],
): Effect.fn.Return<string, FetchFailed, ChildProcessSpawner.ChildProcessSpawner> {
  const [program, ...args] = command;
  const source = command.join(" ");
  const ran = yield* outputOf(ChildProcess.make(program, args)).pipe(
    Effect.mapError((error) => new FetchFailed({
      message: Predicate.isTagged(error.reason, "NotFound") ? `${source}: ${program} is not on PATH` : `${source}: ${error.message}`,
    })),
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

export const run = Effect.fnUntraced(function* (repo: string, command: Command, classify: Classify = jevClassify) {
  const map = yield* readMap(repo);
  if (command.kind === "rules") {
    return { output: map.rules.map(({ id, when, approval }) => ({ id, when, ...(approval === undefined ? {} : { approval }) })), code: 0 };
  }
  const { select } = command;
  const choice = select.by === "task" ? chooseRule(map, yield* classify(map, select.task)) : undefined;
  if (choice?.by === "agent") return { output: { ruleBy: "agent", reason: choice.reason, candidates: choice.candidates }, code: NEEDS_AGENT };
  const ruleId = choice?.by === "jev" ? choice.rule : select.by === "rule" ? select.rule : DEFAULT_RULE;
  const rule = map.rules.find(({ id }) => id === ruleId);
  if (ruleId !== DEFAULT_RULE && rule === undefined) {
    return yield* new BadArguments({ message: `no rule "${ruleId}"; bun run model-pick rules lists them` });
  }
  const now = yield* Clock.currentTimeMillis;
  const pick = pickFrom(map, yield* readQuota(map, command.quota), rule?.use ?? map.default, now);
  if (command.recordFor !== undefined && pick.picked !== null && pick.picked.effort !== undefined) {
    const { model, effort } = pick.picked;
    const path = yield* Path.Path;
    const file = recordPath(command.recordFor);
    yield* attempt(file, (fs) =>
      fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(file, recordJson({ model, effort, time: now }))),
      ),
    );
  }
  const approval = rule?.approval === undefined ? {} : { approval: rule.approval };
  const byJev = choice === undefined ? {} : { ruleBy: choice.by, confidence: choice.confidence };
  return { output: { rule: ruleId, ...byJev, ...approval, ...pick }, code: pick.picked === null ? NO_ROOM : 0 };
});

if (import.meta.main) {
  main(Effect.gen(function* () {
    const { output, code } = yield* run(new URL("../../", import.meta.url).pathname, yield* parseCommand(process.argv.slice(2)));
    console.log(JSON.stringify(output, null, 2));
    process.exitCode = code;
  }));
}
