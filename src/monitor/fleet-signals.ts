import type { Signal } from "./episode-policy";
import { QUARTER_HOUR_MS, confirmedBlocker, reportDeadline, sampleDeadline, type Row } from "./fleet-data";
import { scopeKey } from "./report-data";

type Enrolled = Extract<Row, { kind: "enrolled" }>;
type Cause = Signal["cause"];

const unavailable = (scopeId: string, cause: Cause, sinceIfNew: number, canOpen: boolean): Signal =>
  ({ scopeId, cause, kind: "bad", delayMs: QUARTER_HOUR_MS, sinceIfNew, canOpen, freshness: null });

const reportSilence = (scopeId: string, row: Enrolled, now: number, canOpen: boolean): Signal => {
  const deadline = reportDeadline(row);
  const cause = "report_silent";
  if (now >= deadline) return unavailable(scopeId, cause, deadline - QUARTER_HOUR_MS, canOpen);
  if (row.collection === "accepted") return { scopeId, cause, kind: "clear", resolution: "report_accepted" };
  return { scopeId, cause, kind: "uncertain" };
};

const mismatch = (scopeId: string, layer: "checkout" | "installed", row: Enrolled, now: number, canOpen: boolean): Signal => {
  const cause = layer === "checkout" ? "checkout_mismatch" : "installed_mismatch";
  const observed = row.last;
  if (observed === null || now >= sampleDeadline(observed)) return { scopeId, cause, kind: "uncertain" };
  if (row.comparison[layer] === "stale") {
    return {
      scopeId, cause, kind: "bad", delayMs: 2 * QUARTER_HOUR_MS, sinceIfNew: now,
      freshness: { validUntil: sampleDeadline(observed), receivedAt: Date.parse(observed.receivedAt) },
      canOpen: canOpen && row.collection === "accepted",
    };
  }
  return row.comparison[layer] === "current" && row.collection === "accepted"
    ? { scopeId, cause, kind: "clear", resolution: "matched" } : { scopeId, cause, kind: "uncertain" };
};

const blocker = (scopeId: string, row: Enrolled, now: number, canOpen: boolean): Signal => {
  const cause = "update_refused_dirty";
  const observed = row.last;
  if (observed !== null && now < sampleDeadline(observed)) {
    if (observed.report.facts.checkout.dirty === false && row.collection === "accepted") {
      return { scopeId, cause, kind: "clear", resolution: "cause_cleared" };
    }
    if (confirmedBlocker(observed.report)) {
      return { scopeId, cause, kind: "bad", delayMs: 0, sinceIfNew: now, canOpen, freshness: null };
    }
  }
  return { scopeId, cause, kind: "uncertain" };
};

const manifest = (scopeId: string, row: Enrolled, now: number, canOpen: boolean): Signal => {
  const cause = "manifest_unavailable";
  if (row.desired.current === null) return { scopeId, cause, kind: "uncertain" };
  return row.desired.manifestId === null ? unavailable(scopeId, cause, now, canOpen)
    : { scopeId, cause, kind: "clear", resolution: "target_resolved" };
};

const target = (rows: readonly Enrolled[], now: number, canOpen: boolean): Signal[] => {
  const ref = rows.find(({ desired }) => desired.policy === "ref");
  if (!ref) return [];
  const subject = { scopeId: "desired", cause: "target_unavailable" } as const;
  return [ref.desired.current === null
    ? unavailable(subject.scopeId, subject.cause, ref.desired.lastResolved ? Date.parse(ref.desired.lastResolved.resolvedAt) : now, canOpen)
    : { ...subject, kind: "clear", resolution: "target_resolved" }];
};

export const routeScope = (group: string): string => `routes/${group}`;
const route = (group: string, members: readonly Enrolled[], now: number, canOpen: boolean): Signal => {
  const scopeId = routeScope(group);
  const cause = "route_silent";
  if (members.some(({ collection }) => collection === "accepted")) {
    return { scopeId, cause, kind: "clear", resolution: "report_accepted" };
  }
  const deadline = Math.min(...members.map(reportDeadline));
  if (members.every(({ collection }) => collection === "route_unavailable") && now >= deadline) {
    return unavailable(scopeId, cause, deadline - QUARTER_HOUR_MS, canOpen);
  }
  return { scopeId, cause, kind: "uncertain" };
};

export function fleetSignals(rows: readonly Row[], now: number, canOpen: boolean): Signal[] {
  const enrolled = rows.filter((row) => row.kind === "enrolled");
  const groups = Map.groupBy(enrolled.filter(({ routeGroup }) => routeGroup !== undefined), (row) => row.routeGroup);
  const routes = [...groups].flatMap(([group, members]) =>
    group !== undefined && members.length > 1 ? [route(group, members, now, canOpen)] : []);
  const suppressed = new Set(routes.filter(({ kind }) => kind === "bad").map(({ scopeId }) => scopeId));
  return [...target(enrolled, now, canOpen), ...routes, ...enrolled.flatMap((row) => {
    const id = scopeKey(row.scope);
    const routeHealthy = row.routeGroup === undefined || !suppressed.has(routeScope(row.routeGroup));
    return [
      reportSilence(id, row, now, canOpen && routeHealthy),
      blocker(id, row, now, canOpen),
      mismatch(id, "checkout", row, now, canOpen),
      mismatch(id, "installed", row, now, canOpen),
      manifest(id, row, now, canOpen),
    ];
  })];
}
