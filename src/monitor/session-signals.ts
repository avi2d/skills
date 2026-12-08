import type { Episode } from "./alert-data";
import type { Signal } from "./episode-policy";
import { QUARTER_HOUR_MS, sampleDeadline, type Row } from "./fleet-data";
import { scopeKey } from "./report-data";
import { unattributedLoad } from "./session-data";
import { sessionStatus } from "./session-status";

type Enrolled = Extract<Row, { kind: "enrolled" }>;
type SessionStatus = ReturnType<typeof sessionStatus>;

const launchScope = (account: string, launchId: string): string => `sessions/${account}/${launchId}`;

const mismatch = (scopeId: string, session: SessionStatus, installedCurrent: boolean, now: number, canOpen: boolean): Signal => {
  const cause = "load_mismatch";
  if (session.loaded.status === "current") return { scopeId, cause, kind: "clear", resolution: "matched" };
  if (session.loaded.status === "stale" && installedCurrent) {
    return { scopeId, cause, kind: "bad", sinceIfNew: now, delayMs: 0, canOpen, freshness: null };
  }
  return { scopeId, cause, kind: "uncertain" };
};

const missing = (scopeId: string, session: SessionStatus, canOpen: boolean, unattributed: boolean): Signal => {
  const cause = "receipt_missing";
  if (unattributed) return { scopeId, cause, kind: "uncertain" };
  if (session.loaded.initial !== null || session.loaded.latest !== null) return { scopeId, cause, kind: "clear", resolution: "cause_cleared" };
  return {
    scopeId, cause, kind: "bad", sinceIfNew: Date.parse(session.startedAt),
    delayMs: QUARTER_HOUR_MS, canOpen, freshness: null,
  };
};

const sessionSignals = (row: Enrolled, now: number, canOpen: boolean): Signal[] => {
  const last = row.last;
  if (last === null || row.collection !== "accepted") return [];
  const fresh = now < sampleDeadline(last);
  const account = scopeKey(row.scope);
  return (last.report.sessions ?? []).flatMap((session): Signal[] => {
    const scopeId = launchScope(account, session.launchId);
    const status = sessionStatus(session, row.desired.dispatchers, last.report.facts.checkedAt, last.receivedAt, fresh);
    if (status.retiredAt !== null || status.liveness === "exited") {
      const resolution = status.retiredAt !== null ? "scope_retired" : "scope_ended";
      return [
        { scopeId, cause: "load_mismatch", kind: "clear", resolution },
        { scopeId, cause: "receipt_missing", kind: "clear", resolution },
      ];
    }
    return status.liveness === "active" ? [mismatch(scopeId, status, row.comparison.installed === "current", now, canOpen), missing(scopeId, status, canOpen, unattributedLoad in session)] : [];
  });
};

export function launchAlerts(rows: readonly Row[], now: number, canOpen: boolean): {
  signals: Signal[];
  keepMissing: (episode: Episode) => boolean;
} {
  const enrolled = rows.filter((row) => row.kind === "enrolled");
  const accounts = new Set(enrolled.map((row) => scopeKey(row.scope)));
  return {
    signals: enrolled.flatMap((row) => sessionSignals(row, now, canOpen)),
    keepMissing: ({ cause, scopeId }) => (cause === "load_mismatch" || cause === "receipt_missing") &&
      accounts.has(scopeId.slice("sessions/".length, scopeId.lastIndexOf("/"))),
  };
}
