import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";

export const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export const Identity = Schema.Struct({ machine: Label, environment: Label, account: Label, install: Label });
export type Identity = typeof Identity.Type;
export const scopeKey = ({ machine, environment, account, install }: Identity): string => [machine, environment, account, install].join("/");

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER));
export const Instant = Schema.String.check(Schema.makeFilter((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}));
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
  localSettings: Schema.NullOr(Link),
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

export const Report = Schema.Struct({
  version: Schema.Literal("skills.report.v1"),
  scope: Identity,
  epoch: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)),
  sequence: positiveInt,
  facts: Verify,
  blocker: Schema.optionalKey(Blocker),
});
export type Report = typeof Report.Type;
export const REPORT_LIMIT = 256 * 1024;

const decodeReport = Schema.decodeUnknownEffect(Schema.fromJsonString(Report), { onExcessProperty: "error" });
export const parseReport = (text: string): Effect.Effect<Report, MalformedRecord> => decodeReport(text).pipe(
  Effect.mapError(() => new MalformedRecord({ message: "Expected a skills.report.v1 document." })),
);
