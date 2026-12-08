import { Schema, SchemaTransformation } from "effect";
import { Sha256 } from "./manifest";
import { Instant, Label } from "./scope-data";

export const LaunchId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/));
export const Registration = Schema.Struct({ launchId: LaunchId, scopeId: Schema.String, profile: Label, startedAt: Instant });
export const Timestamp = Schema.Struct({ observedAt: Instant });
export const MAX_LAUNCHES = 64;
export const LEASE_LIFETIME = 30_000;

const envelope = { launchId: LaunchId, sessionId: Sha256, observedAt: Instant, buildId: Sha256, indexDigest: Sha256 };
const piEvent = Schema.Literals(["session_start", "reload"]);
const hookEvent = Schema.Literals(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PreCompact", "Stop", "SessionEnd", "PostModelSwitch"]);
export const LoadReceipt = Schema.Union([
  Schema.Struct({ ...envelope, harness: Schema.Literal("pi"), event: piEvent }),
  Schema.Struct({ ...envelope, harness: Schema.Literals(["claude-code", "codex"]), event: hookEvent }),
]);

export const isInitial = (receipt: typeof LoadReceipt.Type): boolean => receipt.event === "session_start" || receipt.event === "SessionStart";

const within = (at: string, from: string, to: string | null): boolean => from <= at && (to === null || at <= to);

const settlement = { launchId: LaunchId, exitedAt: Schema.NullOr(Instant), retiredAt: Schema.NullOr(Instant) };
export const Settlement = Schema.Struct(settlement).check(
  Schema.makeFilter(({ exitedAt, retiredAt }) => exitedAt !== null || retiredAt !== null),
);

const sessionFields = {
  ...settlement, profile: Label, startedAt: Instant,
  liveAt: Schema.NullOr(Instant),
  initial: Schema.NullOr(LoadReceipt), latest: Schema.NullOr(LoadReceipt),
};
const Session = Schema.Struct(sessionFields).check(Schema.makeFilter((launch) => {
  const { launchId, startedAt, liveAt, exitedAt, retiredAt, initial, latest } = launch;
  return (retiredAt === null || startedAt <= retiredAt) && (exitedAt === null || startedAt <= exitedAt) &&
    (liveAt === null || within(liveAt, startedAt, exitedAt)) &&
    (initial === null || isInitial(initial)) &&
    [initial, latest].every((item) => item === null || (item.launchId === launchId && within(item.observedAt, startedAt, exitedAt)));
}));

export type Session = typeof Session.Type;

const ReportedSession = Schema.Struct({ ...sessionFields, ambiguous: Schema.optionalKey(Schema.Boolean) }).pipe(
  Schema.decodeTo(Session, SchemaTransformation.transform({
    decode: ({ ambiguous, ...session }) => ambiguous === true ? { ...session, initial: null, latest: null } : session,
    encode: (session) => session,
  })),
);

export const SessionReport = Schema.Array(ReportedSession).check(
  Schema.isMaxLength(MAX_LAUNCHES),
  Schema.makeFilter((sessions) => new Set(sessions.map(({ launchId }) => launchId)).size === sessions.length),
);
