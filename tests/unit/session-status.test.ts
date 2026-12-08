import { expect, test } from "bun:test";
import { evaluateEpisodes, type Signal } from "../../src/monitor/episode-policy";
import type { Row } from "../../src/monitor/fleet-data";
import { launchAlerts } from "../../src/monitor/session-signals";
import { sessionStatus } from "../../src/monitor/session-status";
import type { Session } from "../../src/monitor/session-data";

const origin = Date.parse("2026-01-01T00:00:00.000Z");
const minute = 60_000;
const at = (n: number) => origin + n * minute;
const iso = (n: number) => new Date(at(n)).toISOString();
const buildId = "a".repeat(64);
const old = { buildId, indexDigest: "b".repeat(64) };
const wanted = { buildId, indexDigest: "c".repeat(64) };
const dispatchers = { pi: wanted, "claude-code": wanted, codex: wanted };
const launchId = "d".repeat(32);
const sessionId = "e".repeat(64);
const initial = { ...old, launchId, sessionId, harness: "pi", event: "session_start", observedAt: iso(0) } as const;
const registered = {
  launchId, profile: "pi-default", startedAt: iso(0), liveAt: iso(20), exitedAt: null, ambiguous: false, initial: null, latest: null,
} satisfies Session;

const row = (session: Session | null, n: number): Row => ({
  scope: { machine: "m", environment: "e", account: "a", install: "i" },
  kind: "enrolled", enrollmentSince: iso(0), collection: "accepted",
  desired: { policy: "ref", current: null, lastResolved: null, manifestId: null, failedAt: null, dispatchers },
  comparison: { relation: "unknown", behind: null, checkout: "unknown", installed: "unknown" },
  lastComparison: { relation: "unknown", behind: null, checkout: "unknown", installed: "unknown" },
  last: {
    receivedAt: iso(n),
    report: {
      version: "skills.report.v1", scope: { machine: "m", environment: "e", account: "a", install: "i" },
      epoch: "f".repeat(32), sequence: n + 1,
      facts: {
        version: "skills.verify.v1", checkedAt: iso(n), revision: null,
        checkout: { head: null, detached: null, dirty: null, status: "unknown", reason: "checkout_unavailable" },
        installed: null, installedReason: "manifest_unavailable", manifestId: null,
      },
      sessions: session === null ? [] : [session],
    },
  },
});

const signalsAt = (session: Session | null, n: number) => launchAlerts([row(session, n)], at(n), true);
const lastEvidence = (signals: readonly Signal[], n: number) => evaluateEpisodes([], [], signals, at(n));

test("a Pi reload does not replace the initial mismatch or give an ambiguous launch credit", () => {
  const session = { ...registered, initial, latest: { ...initial, ...wanted, event: "reload", observedAt: iso(20) } } satisfies Session;
  expect(sessionStatus(session, dispatchers, iso(20), iso(20), true)).toMatchObject({
    liveness: "active", loaded: { status: "current", initial: { status: "stale" }, latest: { event: "reload", status: "current" } },
  });
  expect(sessionStatus({ ...session, ambiguous: true }, dispatchers, iso(20), iso(20), true)).toMatchObject({
    sessionId: null, loaded: { status: "unknown", reasonCodes: ["ambiguous_session"] },
  });
  expect(sessionStatus(session, dispatchers, iso(20), iso(20), false)).toMatchObject({ liveness: "unknown", loaded: { status: "unknown" } });
});

test("a missing receipt does not alert before grace or on an expired lease", () => {
  const early = signalsAt({ ...registered, liveAt: iso(14) }, 14);
  expect(lastEvidence(early.signals, 14).transitions).toEqual([]);
  const expired = signalsAt({ ...registered, liveAt: iso(14) }, 15);
  expect(lastEvidence(expired.signals, 15).transitions).toEqual([]);
  const active = signalsAt({ ...registered, liveAt: iso(15) }, 15);
  expect(lastEvidence(active.signals, 15).transitions).toMatchObject([{ type: "open", episode: { cause: "receipt_missing" } }]);
});

test("an absent launch does not recover a mismatch but a confirmed exit closes that launch", () => {
  const stale = signalsAt({ ...registered, initial, latest: initial }, 20);
  const opened = lastEvidence(stale.signals, 20).transitions[0] ?? expect.unreachable("expected an immediate mismatch alert");
  expect(opened).toMatchObject({ type: "open", episode: { cause: "load_mismatch" } });
  const absent = signalsAt(null, 21);
  expect(evaluateEpisodes([opened.episode], [], absent.signals, at(21), absent.keepMissing).transitions).toEqual([]);
  const ended = signalsAt({ ...registered, initial, latest: initial, exitedAt: iso(21) }, 21);
  expect(evaluateEpisodes([opened.episode], [], ended.signals, at(21), ended.keepMissing).transitions).toEqual([
    { type: "recovery", resolution: "scope_ended", episode: opened.episode },
  ]);
});
