import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { acceptReport, publicStatus, type Observation, type RouteResult, type Row, type Target } from "./fleet-data";
import { commitCycle, createTables, databaseIn, readCycle, readObservation, readTarget, saveObservation, saveTarget, seenEpoch } from "./fleet-store";
import { fleetConfig, stateDir, type Fleet } from "./monitor-config";
import { scopeKey, type Report } from "./report-data";
import { manifestId, type Manifest } from "./manifest";
import { trustedManifest } from "./manifest-cache";
import { publishReference } from "./trusted-reference";
import { fetchReport } from "./report-route";
import { begin, privateState } from "./state-db";
import { relation, resolveTarget, sourceKey } from "./target";

const iso = (time = Date.now()) => new Date(time).toISOString();

const installedStatus = (facts: Report["facts"] | undefined, expectedId: string | null) => {
  if (!facts || expectedId === null || facts.manifestId !== expectedId) return "unknown";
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
  return { ...(yield* relation(cache, head, target)), checkout, installed: installedStatus(last?.report.facts, manifest) } as const;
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
  if (revision === null) return { current: null, lastResolved: yield* readTarget(db, source), failedAt: iso() };
  const target = { revision, resolvedAt: iso() };
  yield* saveTarget(db, source, target);
  return { current: target, lastResolved: target, failedAt: null };
});

const accountRow = Effect.fnUntraced(function* (
  db: Database, cache: string, state: string, manifests: ReadonlyMap<string, Manifest | null>, at: string,
  target: { current: typeof Target.Type | null; lastResolved: typeof Target.Type | null; failedAt: string | null },
  entry: Fleet["accounts"][number],
) {
  if ("excluded" in entry) {
    yield* publishReference(state, { version: "skills.reference.v1", scope: entry.scope, revision: null, manifest: null });
    return { kind: "not_monitored", scope: entry.scope } satisfies Row;
  }
  const pin = entry.pin === undefined ? null : { revision: entry.pin, resolvedAt: at };
  const current = pin ?? target.current;
  const revision = current?.revision ?? null;
  const manifest = revision === null ? null : manifests.get(revision) ?? null;
  const id = manifest === null ? null : yield* manifestId(manifest);
  const known = pin ?? target.lastResolved;
  const knownManifest = known === null ? null : manifests.get(known.revision) ?? null;
  yield* publishReference(state, {
    version: "skills.reference.v1", scope: entry.scope, revision: known?.revision ?? null, manifest: knownManifest,
  });
  const observed = yield* collect(db, entry, at);
  const comparison = yield* compare(cache, observed.last, revision, id);
  const lastComparison = known?.revision === revision ? comparison
    : yield* compare(cache, observed.last, known?.revision ?? null, knownManifest === null ? null : yield* manifestId(knownManifest));
  return {
    kind: "enrolled", scope: entry.scope, enrollmentSince: observed.since, last: observed.last, collection: observed.collection,
    desired: { policy: pin === null ? "ref" : "pin", current, lastResolved: known, failedAt: target.failedAt, manifestId: id },
    comparison, lastComparison,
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
    : { current: null, lastResolved: null, failedAt: null };
  const revisions = new Set(fleet.accounts.flatMap((entry) => "route" in entry
    ? [entry.pin ?? target.lastResolved?.revision].filter((revision) => revision !== undefined) : []));
  const manifests = new Map(yield* Effect.forEach(revisions, (revision) => trustedManifest(fleet, cache, state, revision).pipe(
    Effect.map((manifest) => [revision, manifest] as const),
  )));
  const accounts = yield* Effect.forEach(fleet.accounts, (entry) => accountRow(db, cache, state, manifests, at, target, entry), { concurrency: 4 });
  yield* commitCycle(db, { committedAt: iso(), accounts });
}));

export const statusCommand = Effect.scoped(Effect.gen(function* () {
  const cycle = yield* readCycle(yield* stateDir);
  console.log(JSON.stringify(publicStatus(cycle, Date.now())));
}));
