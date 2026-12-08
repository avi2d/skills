import type { DispatcherIdentities } from "./manifest";
import { LEASE_LIFETIME, type LoadReceipt, type Session } from "./session-data";

type Receipt = typeof LoadReceipt.Type;
type Expected = typeof DispatcherIdentities.Type | undefined;

const assessment = (receipt: Receipt | null, expected: Expected, comparable: boolean, receivedAt: string) => {
  if (receipt === null) return null;
  const target = expected?.[receipt.harness];
  const status = comparable && target !== undefined
    ? target.buildId === receipt.buildId && target.indexDigest === receipt.indexDigest ? "current" : "stale"
    : "unknown";
  return { ...receipt, receivedAt, status } as const;
};

const livenessOf = ({ exitedAt, liveAt }: Session, checkedAt: string, fresh: boolean) => {
  if (exitedAt !== null) return "exited";
  return fresh && liveAt !== null && Date.parse(checkedAt) - Date.parse(liveAt) < LEASE_LIFETIME ? "active" : "unknown";
};

const ambiguousBinding = ({ ambiguous, initial, latest }: Session): boolean =>
  ambiguous || (initial !== null && latest !== null && (initial.sessionId !== latest.sessionId || initial.harness !== latest.harness));

const reasons = (ambiguous: boolean, fresh: boolean, liveness: ReturnType<typeof livenessOf>, latest: ReturnType<typeof assessment>) => {
  if (ambiguous) return ["ambiguous_session"];
  if (!fresh) return ["report_expired"];
  if (liveness === "unknown") return ["liveness_unknown"];
  if (latest === null) return ["awaiting_receipt"];
  if (latest.status === "stale") return ["load_mismatch"];
  return latest.status === "unknown" ? ["target_unavailable"] : [];
};

type SessionStatus = Omit<Session, "initial" | "latest" | "ambiguous"> & {
  liveness: ReturnType<typeof livenessOf>;
  sessionId: string | null;
  loaded: {
    status: NonNullable<ReturnType<typeof assessment>>["status"];
    reasonCodes: readonly string[];
    initial: ReturnType<typeof assessment>;
    latest: ReturnType<typeof assessment>;
  };
};

export function sessionStatus(session: Session, expected: Expected, checkedAt: string, receivedAt: string, fresh: boolean): SessionStatus {
  const { initial, latest, ambiguous: _ambiguous, ...launch } = session;
  const liveness = livenessOf(session, checkedAt, fresh);
  const ambiguous = ambiguousBinding(session);
  const comparable = session.retiredAt === null && !ambiguous && liveness !== "unknown" && fresh;
  const compared = assessment(latest ?? initial, expected, comparable, receivedAt);
  return {
    ...launch, liveness, sessionId: ambiguous ? null : compared?.sessionId ?? null,
    loaded: {
      status: compared?.status ?? "unknown",
      reasonCodes: session.retiredAt !== null ? ["scope_retired"] : reasons(ambiguous, fresh, liveness, compared),
      initial: assessment(initial, expected, comparable, receivedAt),
      latest: compared,
    },
  };
}
