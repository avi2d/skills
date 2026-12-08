import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { createJournal } from "./alert-store";
import { updateEpisodes } from "./episode-state";
import { fleetSignals } from "./fleet-signals";
import { acceptReport, type Observation, type RouteResult, type Row, type Target } from "./fleet-data";
import { commitCycle, createTables, databaseIn, readObservation, readTarget, saveObservation, saveTarget, seenEpoch } from "./fleet-store";
import { fleetConfig, type Fleet } from "./monitor-config";
import { scopeKey, type Report } from "./report-data";
import { manifestId, type Manifest } from "./manifest";
import { trustedManifest } from "./manifest-cache";
import { publishReference } from "./trusted-reference";
import { fetchReport } from "./report-route";
import { launchAlerts } from "./session-signals";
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
  db: Database, cache: string, manifests: ReadonlyMap<string, Manifest | null>, at: string,
  target: { current: typeof Target.Type | null; lastResolved: typeof Target.Type | null; failedAt: string | null },
  entry: Fleet["accounts"][number],
) {
  if ("excluded" in entry) {
    return { kind: "not_monitored", scope: entry.scope } satisfies Row;
  }
  const pin = entry.pin === undefined ? null : { revision: entry.pin, resolvedAt: at };
  const current = pin ?? target.current;
  const revision = current?.revision ?? null;
  const manifest = revision === null ? null : manifests.get(revision) ?? null;
  const id = manifest === null ? null : yield* manifestId(manifest);
  const known = pin ?? target.lastResolved;
  const knownManifest = known === null ? null : manifests.get(known.revision) ?? null;
  const observed = yield* collect(db, entry, at);
  const comparison = yield* compare(cache, observed.last, revision, id);
  const lastComparison = known?.revision === revision ? comparison
    : yield* compare(cache, observed.last, known?.revision ?? null, knownManifest === null ? null : yield* manifestId(knownManifest));
  return {
    kind: "enrolled", scope: entry.scope, enrollmentSince: observed.since, last: observed.last, collection: observed.collection,
    desired: {
      policy: pin === null ? "ref" : "pin", current, lastResolved: known,
      failedAt: pin === null ? target.failedAt : null, manifestId: id,
      ...(manifest?.dispatchers === undefined ? {} : { dispatchers: manifest.dispatchers }),
    },
    comparison, lastComparison, ...(entry.routeGroup === undefined ? {} : { routeGroup: entry.routeGroup }),
  } satisfies Row;
});

export const refreshCommand = Effect.scoped(Effect.gen(function* () {
  const fleet = yield* fleetConfig;
  const state = yield* privateState;
  const db = yield* begin(databaseIn(state));
  if (db === null) return;
  yield* createTables(db);
  yield* createJournal(db, { id: fleet.producerId ?? "collector", role: "collector" });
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
  const accounts = yield* Effect.forEach(fleet.accounts, (entry) => accountRow(db, cache, manifests, at, target, entry), { concurrency: 4 });
  const now = Date.now();
  const canOpen = fleet.maintenanceUntil === undefined || now >= Date.parse(fleet.maintenanceUntil);
  const { signals, keepMissing } = launchAlerts(accounts, now, canOpen);
  yield* updateEpisodes(db, [...fleetSignals(accounts, now, canOpen), ...signals], now, keepMissing);
  yield* commitCycle(db, { committedAt: iso(now), accounts });
  yield* Effect.forEach(accounts, (row) => {
    const revision = row.kind === "enrolled" ? row.desired.lastResolved?.revision ?? null : null;
    const last = row.kind === "enrolled" ? row.last : null;
    const manifest = revision === null ? null : manifests.get(revision) ?? null;
    const settled = (last?.report.sessions ?? [])
      .filter(({ exitedAt, retiredAt }) => exitedAt !== null || retiredAt !== null)
      .map(({ launchId, exitedAt, retiredAt }) => ({ launchId, exitedAt, retiredAt }));
    const envelope = { scope: row.scope, revision, manifest };
    return publishReference(state, settled.length === 0 && manifest?.version !== "skills.manifest.v2"
      ? { version: "skills.reference.v1", ...envelope }
      : { version: "skills.reference.v2", ...envelope, settled });
  });
}));
