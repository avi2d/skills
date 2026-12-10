import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";
import { SessionReport } from "./session-data";
import { Identity, Instant } from "./scope-data";

export { Identity, Instant, Label, scopeKey } from "./scope-data";

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER));
const Finding = Schema.Union([
  Schema.Struct({ status: Schema.Literal("current") }),
  Schema.Struct({ status: Schema.Literal("stale"), reason: Schema.Literals(["missing", "wrong_target", "bytes_mismatch", "settings_mismatch", "hub_membership_mismatch"]) }),
  Schema.Struct({ status: Schema.Literal("unknown"), reason: Schema.Literals(["unreadable", "target_not_verified"]) }),
]);
const Link = Schema.Struct({ link: Finding, contents: Finding });
const Installed = Schema.Struct({
  links: Schema.Array(Link),
  hub: Schema.Struct({ links: Schema.Array(Finding), membership: Finding, members: Schema.NullOr(Schema.Array(Finding)) }),
  merged: Schema.Array(Finding),
  grafts: Schema.NullOr(Schema.Array(Finding)),
  // A report from an older checkout still carries this, and the collector reads past it.
  localSettings: Schema.optionalKey(Schema.NullOr(Link)),
});
const Verify = Schema.Struct({
  version: Schema.Literal("skills.verify.v1"),
  checkedAt: Instant,
  revision: Schema.NullOr(Commit),
  checkout: Schema.Struct({
    head: Schema.NullOr(Commit), detached: Schema.NullOr(Schema.Boolean), dirty: Schema.NullOr(Schema.Boolean),
    status: Schema.Literals(["current", "stale", "unknown"]),
    reason: Schema.NullOr(Schema.Literals(["revision_unavailable", "revision_mismatch", "checkout_unavailable", "changed_during_check"])),
  }),
  installed: Schema.NullOr(Installed),
  installedReason: Schema.NullOr(Schema.Literals(["checkout_unavailable", "changed_during_check", "manifest_unavailable", "home_unavailable"])),
  manifestId: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))),
});

export const Blocker = Schema.Literal("update_refused_dirty");

const envelope = {
  scope: Identity,
  epoch: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)),
  sequence: positiveInt,
  facts: Verify,
  blocker: Schema.optionalKey(Blocker),
};
export const Report = Schema.Union([
  Schema.Struct({ version: Schema.Literal("skills.report.v1"), ...envelope, sessions: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ version: Schema.Literal("skills.report.v2"), ...envelope, sessions: SessionReport }),
]).check(Schema.makeFilter(({ facts, sessions }) => (sessions ?? []).every((session) =>
  [session.startedAt, session.liveAt, session.exitedAt, session.retiredAt, session.initial?.observedAt, session.latest?.observedAt]
    .every((at) => at == null || at <= facts.checkedAt),
)));
export type Report = typeof Report.Type;
export const REPORT_LIMIT = 256 * 1024;

const ReportJson = Schema.fromJsonString(Report);
const parseOptions = { onExcessProperty: "error" } as const;
const decodeReport = Schema.decodeUnknownEffect(ReportJson, parseOptions);
const encodeReport = Schema.encodeEffect(ReportJson, parseOptions);
const reportError = () => new MalformedRecord({ message: "Expected a skills.report.v1 or skills.report.v2 document." });

export const parseReport = (text: string): Effect.Effect<Report, MalformedRecord> =>
  decodeReport(text).pipe(Effect.mapError(reportError));
export const formatReport = (report: Report): Effect.Effect<string, MalformedRecord> =>
  encodeReport(report).pipe(Effect.mapError(reportError));
