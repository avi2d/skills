import { Effect, Option } from "effect";
import { attempt, unlessAbsent } from "../platform/files";
import { QUARTER_HOUR_MS, publicStatus, unknownComparison, type Row } from "./fleet-data";
import { fleetSignals, routeScope } from "./fleet-signals";
import { databaseIn, readCycle } from "./fleet-store";
import { fleetConfig, stateDir, type Fleet } from "./monitor-config";

const unobserved = (entry: Fleet["accounts"][number], at: string): Row => {
  if ("excluded" in entry) return { kind: "not_monitored", scope: entry.scope };
  return {
    kind: "enrolled", scope: entry.scope, enrollmentSince: at, last: null, collection: "unobserved",
    desired: { policy: entry.pin === undefined ? "ref" : "pin", current: null, lastResolved: null, failedAt: null, manifestId: null },
    comparison: unknownComparison, lastComparison: unknownComparison,
  };
};

const collectorStatus = (committedAt: string | null, now: number) => {
  if (committedAt === null) return { status: "unknown", validUntil: null };
  const until = Date.parse(committedAt) + QUARTER_HOUR_MS;
  return { status: now >= until ? "silent" : "current", validUntil: new Date(until).toISOString() };
};

const annotate = (cycle: Parameters<typeof publicStatus>[0], now: number, status: ReturnType<typeof publicStatus>) => {
  const routes = new Set(fleetSignals(cycle.accounts, now, false)
    .filter(({ cause, kind }) => cause === "route_silent" && kind === "bad").map(({ scopeId }) => scopeId));
  return status.accounts.map((row) => {
    if (row.kind === "not_monitored" || row.routeGroup === undefined || row.status !== "silent") return row;
    const parent = routeScope(row.routeGroup);
    return routes.has(parent) ? { ...row, suppressedBy: parent } : row;
  });
};

export const statusCommand = Effect.gen(function* () {
  const state = yield* stateDir;
  const file = databaseIn(state);
  const exists = yield* unlessAbsent(attempt(file, (fs) => fs.stat(file)));
  const now = Date.now();
  if (Option.isNone(exists)) {
    const fleet = yield* fleetConfig;
    const cycle = { committedAt: null, accounts: fleet.accounts.map((entry) => unobserved(entry, new Date(now).toISOString())) };
    console.log(JSON.stringify({
      ...publicStatus(cycle, now), collector: { id: fleet.producerId ?? "collector", ...collectorStatus(null, now) },
      activeEpisodes: [], eventCursor: "0",
    }));
    return;
  }
  const { cycle, journal } = yield* readCycle(state);
  const status = publicStatus(cycle, now);
  console.log(JSON.stringify({
    ...status, accounts: annotate(cycle, now, status),
    collector: { id: journal?.producer.id ?? "collector", ...collectorStatus(cycle.committedAt, now) },
    activeEpisodes: journal?.activeEpisodes ?? [], eventCursor: journal?.eventCursor ?? "0",
  }));
}).pipe(Effect.scoped);
