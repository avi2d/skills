import type { DispatcherIdentities } from "./manifest";
import { LEASE_LIFETIME, unattributedLoad, type CollectedSession, type LoadReceipt, type Session } from "./session-data";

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

const reasons = (fresh: boolean, liveness: ReturnType<typeof livenessOf>, latest: ReturnType<typeof assessment>, unattributed: boolean) => {
  if (!fresh) return ["report_expired"];
  if (liveness === "unknown") return ["liveness_unknown"];
  if (unattributed) return ["load_unattributed"];
  if (latest === null) return ["awaiting_receipt"];
  if (latest.status === "stale") return ["load_mismatch"];
  return latest.status === "unknown" ? ["target_unavailable"] : [];
};

type SessionStatus = Omit<Session, "initial" | "latest"> & {
  liveness: ReturnType<typeof livenessOf>;
  sessionId: string | null;
  loaded: {
    status: NonNullable<ReturnType<typeof assessment>>["status"];
    reasonCodes: readonly string[];
    initial: ReturnType<typeof assessment>;
    latest: ReturnType<typeof assessment>;
  };
};

export function sessionStatus(session: CollectedSession, expected: Expected, checkedAt: string, receivedAt: string, fresh: boolean): SessionStatus {
  const { initial, latest, ...launch } = session;
  const liveness = livenessOf(session, checkedAt, fresh);
  const comparable = session.retiredAt === null && liveness !== "unknown" && fresh;
  const compared = assessment(latest, expected, comparable, receivedAt);
  return {
    ...launch, liveness, sessionId: compared?.sessionId ?? null,
    loaded: {
      status: compared?.status ?? "unknown",
      reasonCodes: session.retiredAt !== null ? ["scope_retired"] : reasons(fresh, liveness, compared, unattributedLoad in session),
      initial: assessment(initial, expected, comparable, receivedAt),
      latest: compared,
    },
  };
}
