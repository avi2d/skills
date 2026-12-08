import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";
import { Identity, Instant, Report } from "./report-data";

const REPORT_MAX_AGE_MS = 15 * 60_000;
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
});
const Row = Schema.Union([
  Schema.Struct({ scope: Identity, kind: Schema.Literal("not_monitored") }),
  Schema.Struct({
    scope: Identity, kind: Schema.Literal("enrolled"), enrollmentSince: Instant, desired: Desired,
    last: Schema.NullOr(Observation), comparison: Comparison, lastComparison: Comparison, collection: RouteResult,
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
  if (sample < now - REPORT_MAX_AGE_MS || sample > now + futureSkewMs) return "sample_out_of_range";
  if (previous === null) return "accepted";
  if (previous.report.epoch === candidate.epoch) {
    if (candidate.sequence <= previous.report.sequence) return "replay";
  } else if (epochSeen) {
    return "replay";
  }
  return sample <= Date.parse(previous.report.facts.checkedAt) ? "replay" : "accepted";
}

const unknownComparison = { relation: "unknown", behind: null, checkout: "unknown", installed: "unknown" } as const;

const statusRow = (row: Row, now: number) => {
  if (row.kind === "not_monitored") return row;
  const ageMs = row.last === null ? null : Math.max(0, now - Math.min(
    Date.parse(row.last.report.facts.checkedAt), Date.parse(row.last.receivedAt),
  ));
  const freshness = ageMs === null ? "unobserved" : ageMs < REPORT_MAX_AGE_MS ? "fresh" : "expired";
  const { comparison, lastComparison, ...account } = row;
  return {
    ...account, ageMs, freshness,
    comparison: freshness === "fresh" ? comparison : unknownComparison,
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
