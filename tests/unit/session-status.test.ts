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
  launchId, profile: "pi-default", startedAt: iso(0), liveAt: iso(20), exitedAt: null, retiredAt: null, initial: null, latest: null,
} satisfies Session;

type Installed = Extract<Row, { kind: "enrolled" }>["comparison"]["installed"];

const row = (session: Session | null, n: number, installed: Installed): Row => ({
  scope: { machine: "m", environment: "e", account: "a", install: "i" },
  kind: "enrolled", enrollmentSince: iso(0), collection: "accepted",
  desired: { policy: "ref", current: null, lastResolved: null, manifestId: null, failedAt: null, dispatchers },
  comparison: { relation: "unknown", behind: null, checkout: "unknown", installed },
  lastComparison: { relation: "unknown", behind: null, checkout: "unknown", installed: "unknown" },
  last: {
    receivedAt: iso(n),
    report: {
      version: "skills.report.v2", scope: { machine: "m", environment: "e", account: "a", install: "i" },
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

const signalsAt = (session: Session | null, n: number, installed: Installed = "current") => launchAlerts([row(session, n, installed)], at(n), true);
const lastEvidence = (signals: readonly Signal[], n: number) => evaluateEpisodes([], [], signals, at(n));

test("a Pi reload under a new session ID does not replace or invalidate the initial mismatch", () => {
  const nextId = "9".repeat(64);
  const session = { ...registered, initial, latest: { ...initial, ...wanted, sessionId: nextId, event: "reload", observedAt: iso(20) } } satisfies Session;
  expect(sessionStatus(session, dispatchers, iso(20), iso(20), true)).toMatchObject({
    sessionId: nextId, liveness: "active",
    loaded: { status: "current", initial: { sessionId, status: "stale" }, latest: { event: "reload", status: "current" } },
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

test("an initial receipt without a usable latest one is not reported as the stale current load", () => {
  const session = { ...registered, initial, latest: null } satisfies Session;
  expect(sessionStatus(session, dispatchers, iso(20), iso(20), true)).toMatchObject({
    sessionId: null, loaded: { status: "unknown", reasonCodes: ["awaiting_receipt"], initial: { status: "stale" }, latest: null },
  });
  expect(lastEvidence(signalsAt(session, 20).signals, 20).transitions).toEqual([]);
});

test("a moved target opens no load mismatch until the install is current, and install drift does not close one", () => {
  const live = { ...registered, initial, latest: initial } satisfies Session;
  for (const installed of ["stale", "unknown"] as const) {
    expect(lastEvidence(signalsAt(live, 20, installed).signals, 20).transitions).toEqual([]);
  }
  const renewed = (n: number) => ({ ...live, liveAt: iso(n) });
  const opened = lastEvidence(signalsAt(renewed(21), 21).signals, 21).transitions[0] ?? expect.unreachable("expected a mismatch once installed");
  expect(opened).toMatchObject({ type: "open", episode: { cause: "load_mismatch" } });
  const drifted = signalsAt(renewed(22), 22, "stale");
  expect(drifted.signals).toContainEqual(expect.objectContaining({ cause: "load_mismatch", kind: "uncertain" }));
  expect(evaluateEpisodes([opened.episode], [], drifted.signals, at(22), drifted.keepMissing).transitions).toEqual([]);
});

test("retirement closes both causes without proving exit or a matching load", () => {
  for (const session of [registered, { ...registered, initial, latest: initial }]) {
    const opened = lastEvidence(signalsAt(session, 20).signals, 20).transitions[0] ?? expect.unreachable("expected an episode");
    const retired = { ...session, liveAt: null, retiredAt: iso(21) };
    const evidence = signalsAt(retired, 21);
    expect(sessionStatus(retired, dispatchers, iso(21), iso(21), true)).toMatchObject({
      liveness: "unknown", retiredAt: iso(21), loaded: { status: "unknown", reasonCodes: ["scope_retired"] },
    });
    expect(evaluateEpisodes([opened.episode], [], evidence.signals, at(21), evidence.keepMissing).transitions).toEqual([
      { type: "recovery", resolution: "scope_retired", episode: opened.episode },
    ]);
  }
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
