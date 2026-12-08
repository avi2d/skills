import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";
import { DispatcherIdentities } from "./manifest";
import { Identity, Instant, Label, Report } from "./report-data";
import { sessionStatus } from "./session-status";

export const QUARTER_HOUR_MS = 15 * 60_000;
const futureSkewMs = 60_000;
export const Observation = Schema.Struct({ report: Report, receivedAt: Instant });
export type Observation = typeof Observation.Type;

export const RouteResult = Schema.Literals([
  "accepted", "replay", "sample_out_of_range", "route_unavailable", "invalid_report", "identity_mismatch",
]);
const assessment = Schema.Literals(["current", "stale", "unknown"]);
const Comparison = Schema.Struct({
  relation: Schema.Literals(["behind", "ahead", "diverged", "equal", "unknown"]),
  behind: Schema.NullOr(Schema.Int),
  checkout: assessment,
  installed: assessment,
});
export const Target = Schema.Struct({
  revision: Commit, resolvedAt: Instant,
});
const Desired = Schema.Struct({
  policy: Schema.Literals(["pin", "ref"]),
  current: Schema.NullOr(Target),
  lastResolved: Schema.NullOr(Target),
  failedAt: Schema.NullOr(Instant),
  manifestId: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))),
  dispatchers: Schema.optionalKey(DispatcherIdentities),
});
const Row = Schema.Union([
  Schema.Struct({ scope: Identity, kind: Schema.Literal("not_monitored") }),
  Schema.Struct({
    scope: Identity, kind: Schema.Literal("enrolled"), enrollmentSince: Instant, desired: Desired,
    last: Schema.NullOr(Observation), comparison: Comparison, lastComparison: Comparison, collection: RouteResult,
    routeGroup: Schema.optionalKey(Label),
  }),
]);
export type Row = typeof Row.Type;

export const Cycle = Schema.Struct({
  committedAt: Instant, accounts: Schema.Array(Row),
});

export const fromStored = <S extends Schema.Decoder<unknown>>(schema: S): ((text: string) => Effect.Effect<S["Type"], MalformedRecord>) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema), { onExcessProperty: "error" });
  return (text: string) => decode(text).pipe(
    Effect.mapError(() => new MalformedRecord({ message: "Skills SQLite state has an invalid record." })),
  );
};

export function acceptReport(candidate: Report, previous: Observation | null, epochSeen: boolean, now: number): typeof RouteResult.Type {
  const sample = Date.parse(candidate.facts.checkedAt);
  if (sample < now - QUARTER_HOUR_MS || sample > now + futureSkewMs) return "sample_out_of_range";
  if (previous === null) return "accepted";
  if (previous.report.epoch === candidate.epoch) {
    if (candidate.sequence <= previous.report.sequence) return "replay";
  } else if (epochSeen) {
    return "replay";
  }
  return sample <= Date.parse(previous.report.facts.checkedAt) ? "replay" : "accepted";
}

const unknownComparison = { relation: "unknown", behind: null, checkout: "unknown", installed: "unknown" } as const;

export const sampleDeadline = (last: Observation): number =>
  Math.min(Date.parse(last.report.facts.checkedAt), Date.parse(last.receivedAt)) + QUARTER_HOUR_MS;

export const reportDeadline = (row: Extract<Row, { kind: "enrolled" }>): number =>
  Date.parse(row.last?.receivedAt ?? row.enrollmentSince) + QUARTER_HOUR_MS;

const rowAssessment = (comparison: typeof Comparison.Type, silent: boolean, blocked: boolean) => {
  if (silent) return "silent";
  if (blocked) return "blocked";
  const layers = [comparison.checkout, comparison.installed];
  if (layers.includes("stale")) return "stale";
  return layers.includes("unknown") ? "unknown" : "current";
};

const rowReasons = (row: Extract<Row, { kind: "enrolled" }>, comparison: typeof Comparison.Type, fresh: boolean, silent: boolean, blocked: boolean) => [
  ...(silent ? ["report_silent"] : []),
  ...(blocked ? ["update_refused_dirty"] : []),
  ...(comparison.checkout === "stale" ? ["checkout_mismatch"] : []),
  ...(comparison.installed === "stale" ? ["installed_mismatch"] : []),
  ...(row.desired.current === null ? [row.desired.failedAt === null ? "target_unobserved" : "target_unavailable"] : row.desired.manifestId === null ? ["manifest_unavailable"] : []),
  ...(fresh ? [] : [row.last === null ? "report_unobserved" : "report_expired"]),
];

export const confirmedBlocker = (report: Report): boolean =>
  report.blocker === "update_refused_dirty" && report.facts.checkout.dirty === true;

const statusRow = (row: Row, now: number) => {
  if (row.kind === "not_monitored") return { ...row, status: "not_monitored" as const, reasonCodes: [] };
  const ageMs = row.last === null ? null : Math.max(0, now - sampleDeadline(row.last) + QUARTER_HOUR_MS);
  const freshness = ageMs === null ? "unobserved" : ageMs < QUARTER_HOUR_MS ? "fresh" : "expired";
  const { lastComparison, desired, ...account } = row;
  const { dispatchers, ...target } = desired;
  const comparison = freshness === "fresh" ? row.comparison : unknownComparison;
  const silent = now >= reportDeadline(row);
  const blocked = row.last !== null && freshness === "fresh" && confirmedBlocker(row.last.report);
  const status = rowAssessment(comparison, silent, blocked);
  const reasonCodes = rowReasons(row, comparison, freshness === "fresh", silent, blocked);
  const last = row.last;
  return {
    ...account, desired: target, ageMs, freshness, status, comparison, reasonCodes,
    launchCoverage: last?.report.sessions === undefined ? "unknown" as const : "registered_only" as const,
    sessions: last === null ? [] : (last.report.sessions ?? []).map((session) => sessionStatus(
      session, dispatchers, last.report.facts.checkedAt, last.receivedAt, freshness === "fresh",
    )),
    lastComparison: row.last === null ? null : lastComparison,
  };
};

export function publicStatus(cycle: typeof Cycle.Type, now: number): {
  version: "skills.status.v1";
  asOf: string;
  committedAt: string;
  accounts: Array<ReturnType<typeof statusRow>>;
} {
  return {
    version: "skills.status.v1", asOf: new Date(now).toISOString(), committedAt: cycle.committedAt,
    accounts: cycle.accounts.map((row) => statusRow(row, now)),
  };
}
