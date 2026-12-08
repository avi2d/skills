import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { acceptReport, publicStatus, type Observation, type RouteResult, type Row, type Target } from "./fleet-data";
import { commitCycle, createTables, databaseIn, readCycle, readObservation, readTarget, saveObservation, saveTarget, seenEpoch } from "./fleet-store";
import { fleetConfig, stateDir, type Fleet } from "./monitor-config";
import { scopeKey, type Report } from "./report-data";
import { fetchReport } from "./report-route";
import { begin, privateState } from "./state-db";
import { expectedManifestId, relation, resolveTarget, sourceKey } from "./target";

const iso = (time = Date.now()) => new Date(time).toISOString();

const installedStatus = (facts: Report["facts"] | undefined, revision: string | null, manifestId: string | null) => {
  if (!facts || revision === null || manifestId === null || facts.revision !== revision || facts.manifestId !== manifestId) return "unknown";
  const current = facts.installed;
  if (current === null) return "unknown";
  const findings = [
    ...current.links.flatMap(({ link, contents }) => [link, contents]),
    ...current.hub.links, current.hub.membership, ...(current.hub.members ?? []),
    ...current.merged, ...(current.grafts ?? []),
    ...(current.localSettings ? [current.localSettings.link, current.localSettings.contents] : []),
  ];
  if (findings.some(({ status }) => status === "stale")) return "stale";
  return current.grafts === null || current.localSettings === null || current.hub.members === null ||
    findings.some(({ status }) => status === "unknown") ? "unknown" : "current";
};

const compare = Effect.fnUntraced(function* (cache: string, last: Observation | null, target: string | null, manifest: string | null) {
  const head = last?.report.facts.checkout.head ?? null;
  const checkout = head === null || target === null ? "unknown" : head === target ? "current" : "stale";
  return { ...(yield* relation(cache, head, target)), checkout, installed: installedStatus(last?.report.facts, target, manifest) } as const;
});

const collect = Effect.fnUntraced(function* (
  db: Database, entry: Extract<Fleet["accounts"][number], { route: object }>, at: string,
) {
  const key = scopeKey(entry.scope);
  const { since, last } = yield* readObservation(db, key, at);
  const fetched = yield* fetchReport(entry);
  if (fetched.kind === "rejected") return { since, last, collection: fetched.reason };
  const time = Date.now();
  const epochSeen = yield* seenEpoch(db, key, fetched.report);
  const collection: typeof RouteResult.Type = acceptReport(fetched.report, last, epochSeen, time);
  if (collection !== "accepted") return { since, last, collection };
  const accepted = { report: fetched.report, receivedAt: iso(time) };
  yield* saveObservation(db, key, accepted);
  return { since, last: accepted, collection };
});

const currentTarget = Effect.fnUntraced(function* (db: Database, fleet: Fleet, cache: string) {
  const source = sourceKey(fleet);
  const revision = yield* resolveTarget(fleet, cache);
  if (revision === null) return { current: null, lastResolved: yield* readTarget(db, source) };
  const target = { revision, resolvedAt: iso() };
  yield* saveTarget(db, source, target);
  return { current: target, lastResolved: target };
});

const accountRow = Effect.fnUntraced(function* (
  db: Database, cache: string, manifestDir: string, at: string,
  target: { current: typeof Target.Type | null; lastResolved: typeof Target.Type | null },
  entry: Fleet["accounts"][number],
) {
  if ("excluded" in entry) return { kind: "not_monitored", scope: entry.scope } satisfies Row;
  const observed = yield* collect(db, entry, at);
  const pin = entry.pin === undefined ? null : { revision: entry.pin, resolvedAt: at };
  const current = pin ?? target.current;
  const revision = current?.revision ?? null;
  const manifestId = revision === null ? null : yield* expectedManifestId(manifestDir, revision);
  return {
    kind: "enrolled", scope: entry.scope, enrollmentSince: observed.since, last: observed.last, collection: observed.collection,
    desired: { policy: pin === null ? "ref" : "pin", current, lastResolved: pin ?? target.lastResolved, manifestId },
    comparison: yield* compare(cache, observed.last, revision, manifestId),
  } satisfies Row;
});

export const refreshCommand = Effect.scoped(Effect.gen(function* () {
  const fleet = yield* fleetConfig;
  const state = yield* privateState;
  const db = yield* begin(databaseIn(state));
  if (db === null) return;
  yield* createTables(db);
  const cache = `${state}/upstream.git`;
  const at = iso();
  const target = fleet.accounts.some((entry) => "route" in entry && entry.pin === undefined)
    ? yield* currentTarget(db, fleet, cache)
    : { current: null, lastResolved: null };
  const accounts = yield* Effect.forEach(fleet.accounts, (entry) => accountRow(db, cache, fleet.manifestDir, at, target, entry), { concurrency: 4 });
  yield* commitCycle(db, { committedAt: iso(), accounts });
}));

export const statusCommand = Effect.scoped(Effect.gen(function* () {
  const cycle = yield* readCycle(yield* stateDir);
  console.log(JSON.stringify(publicStatus(cycle, Date.now())));
}));
