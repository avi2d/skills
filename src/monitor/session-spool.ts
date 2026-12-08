import { Effect, Option, Schema } from "effect";
import { attempt, unlessAbsent } from "../platform/files";
import { textAt } from "./read-files";
import { isInitial, LaunchId, LEASE_LIFETIME, LoadReceipt, MAX_LAUNCHES, Registration, Timestamp, type Session } from "./session-data";

const read = <T>(file: string, schema: Schema.Decoder<T>) => textAt(file, 4096).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema), { onExcessProperty: "error" })),
  Effect.option,
  Effect.map(Option.getOrNull),
);
const isLaunch = Schema.is(LaunchId);

const readLaunch = Effect.fnUntraced(function* (root: string, launchId: string, scopeId: string, sample: string) {
  const dir = `${root}/${launchId}`;
  const registration = yield* read(`${dir}/launch.json`, Registration);
  if (registration?.scopeId !== scopeId || registration.launchId !== launchId || registration.startedAt > sample) return null;
  const { startedAt, profile } = registration;
  const [exit, lease, first, last, ambiguous] = yield* Effect.all([
    read(`${dir}/exit.json`, Timestamp), read(`${dir}/lease.json`, Timestamp),
    read(`${dir}/initial.json`, LoadReceipt), read(`${dir}/latest.json`, LoadReceipt),
    attempt(dir, (fs) => fs.exists(`${dir}/ambiguous`)).pipe(Effect.orElseSucceed(() => true)),
  ]);
  const within = (at: string, bound: string) => startedAt <= at && at <= bound;
  const exitedAt = exit !== null && within(exit.observedAt, sample) ? exit.observedAt : null;
  const end = exitedAt ?? sample;
  const liveAt = lease !== null && within(lease.observedAt, end) && Date.parse(sample) - Date.parse(lease.observedAt) < LEASE_LIFETIME
    ? lease.observedAt : null;
  const valid = (item: typeof LoadReceipt.Type | null) => item?.launchId === launchId && within(item.observedAt, end) ? item : null;
  const initial = first !== null && isInitial(first) ? valid(first) : null;
  const latest = valid(last) ?? initial;
  return { launchId, profile, startedAt, liveAt, exitedAt, ambiguous, initial, latest } satisfies Session;
});

const byRecent = (a: Session, b: Session): number =>
  Number(a.exitedAt !== null) - Number(b.exitedAt !== null) || b.startedAt.localeCompare(a.startedAt) || a.launchId.localeCompare(b.launchId);

export const readSessions = Effect.fnUntraced(function* (state: string, scopeId: string, sample: string) {
  const root = `${state}/launches`;
  const listed = yield* attempt(root, (fs) => fs.readDirectory(root)).pipe(unlessAbsent, Effect.option);
  if (Option.isNone(listed)) return undefined;
  const names = Option.getOrElse(listed.value, (): string[] => []);
  const launches = yield* Effect.forEach(names.filter(isLaunch), (id) => readLaunch(root, id, scopeId, sample), { concurrency: 8 });
  return launches.filter((item) => item !== null).sort(byRecent).slice(0, MAX_LAUNCHES);
});
