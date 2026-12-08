import { Effect } from "effect";
import { QUARTER_HOUR_MS, publicStatus } from "./fleet-data";
import { fleetSignals, routeScope } from "./fleet-signals";
import { readCycle } from "./fleet-store";
import { stateDir } from "./monitor-config";

const collectorStatus = (committedAt: string, now: number) => {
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
  const { cycle, journal } = yield* readCycle(yield* stateDir);
  const now = Date.now();
  const status = publicStatus(cycle, now);
  console.log(JSON.stringify({
    ...status, accounts: annotate(cycle, now, status),
    collector: { id: journal?.producer.id ?? "collector", ...collectorStatus(cycle.committedAt, now) },
    activeEpisodes: journal?.activeEpisodes ?? [], eventCursor: journal?.eventCursor ?? "0",
  }));
}).pipe(Effect.scoped);
