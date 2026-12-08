import { Effect, Option, Schema } from "effect";
import { attempt, unlessAbsent } from "../platform/files";
import { textAt } from "./read-files";
import { replaceRecord } from "./replace-record";
import { isInitial, LaunchId, LEASE_LIFETIME, LoadReceipt, MAX_LAUNCHES, Registration, Settlement, Timestamp, type Session } from "./session-data";

const read = <T>(file: string, schema: Schema.Decoder<T>) => textAt(file, 4096).pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(schema), { onExcessProperty: "error" })),
  Effect.option,
  Effect.map(Option.getOrNull),
);
const isLaunch = Schema.is(LaunchId);
type Settled = typeof Settlement.Type;
const sameEnd = (a: Settled, b: Settled): boolean =>
  a.launchId === b.launchId && a.exitedAt === b.exitedAt && a.retiredAt === b.retiredAt;
const terminal = (session: Pick<Session, "exitedAt" | "retiredAt">): boolean => session.exitedAt !== null || session.retiredAt !== null;

const readLaunch = Effect.fnUntraced(function* (root: string, launchId: string, scopeId: string, sample: string) {
  const dir = `${root}/${launchId}`;
  const registration = yield* read(`${dir}/launch.json`, Registration);
  if (registration?.scopeId !== scopeId || registration.launchId !== launchId || registration.startedAt > sample) return null;
  const { startedAt, profile } = registration;
  const [exit, retirement, lease, first, last, ambiguous] = yield* Effect.all([
    read(`${dir}/exit.json`, Timestamp), read(`${dir}/retired.json`, Timestamp), read(`${dir}/lease.json`, Timestamp),
    read(`${dir}/initial.json`, LoadReceipt), read(`${dir}/latest.json`, LoadReceipt),
    attempt(dir, (fs) => fs.exists(`${dir}/ambiguous`)).pipe(Effect.orElseSucceed(() => true)),
  ]);
  const within = (at: string, bound: string) => startedAt <= at && at <= bound;
  const exitedAt = exit !== null && within(exit.observedAt, sample) ? exit.observedAt : null;
  const retiredAt = retirement !== null && within(retirement.observedAt, sample) ? retirement.observedAt : null;
  const end = exitedAt ?? sample;
  const liveAt = lease !== null && within(lease.observedAt, end) && Date.parse(sample) - Date.parse(lease.observedAt) < LEASE_LIFETIME
    ? lease.observedAt : null;
  const valid = (item: typeof LoadReceipt.Type | null) => item?.launchId === launchId && within(item.observedAt, end) ? item : null;
  const initial = first !== null && isInitial(first) ? valid(first) : null;
  const latest = valid(last) ?? initial;
  return { launchId, profile, startedAt, liveAt, exitedAt, retiredAt, ambiguous, initial, latest } satisfies Session;
});

const acknowledged = Effect.fnUntraced(function* (root: string, session: Session, settled: readonly Settled[]) {
  if (!terminal(session)) return false;
  const file = `${root}/${session.launchId}/collected.json`;
  const previous = yield* read(file, Settlement);
  if (previous !== null && sameEnd(previous, session)) return true;
  const accepted = settled.find((item) => sameEnd(item, session));
  if (accepted === undefined) return false;
  yield* replaceRecord(file, JSON.stringify(accepted));
  return true;
});

const priority = ({ session, collected }: { session: Session; collected: boolean }): number =>
  !terminal(session) ? 0 : collected ? 2 : 1;

export const readSessions = Effect.fnUntraced(function* (
  state: string, scopeId: string, sample: string, settled: readonly Settled[] = [],
) {
  const root = `${state}/launches`;
  const listed = yield* attempt(root, (fs) => fs.readDirectory(root)).pipe(unlessAbsent, Effect.option);
  if (Option.isNone(listed)) return undefined;
  const names = Option.getOrElse(listed.value, (): string[] => []);
  const launches = yield* Effect.forEach(names.filter(isLaunch), (id) => Effect.gen(function* () {
    const session = yield* readLaunch(root, id, scopeId, sample);
    return session === null ? null : { session, collected: yield* acknowledged(root, session, settled) };
  }), { concurrency: 8 });
  const ordered = launches.filter((item) => item !== null).sort((a, b) =>
    priority(a) - priority(b) || b.session.startedAt.localeCompare(a.session.startedAt) || a.session.launchId.localeCompare(b.session.launchId));
  yield* Effect.forEach(ordered.slice(MAX_LAUNCHES).filter(({ session, collected }) => collected && session.exitedAt !== null), ({ session }) =>
    attempt(root, (fs) => fs.remove(`${root}/${session.launchId}`, { recursive: true })));
  return ordered.slice(0, MAX_LAUNCHES).map(({ session }) => session);
});
