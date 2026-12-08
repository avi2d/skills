import { expect, test } from "bun:test";
import type { Cycle, Observation } from "../../src/monitor/fleet-data";
import { acceptReport, publicStatus } from "../../src/monitor/fleet-data";

const minute = 60_000;
const origin = Date.parse("2026-01-01T00:00:00.000Z");
const scope = { machine: "m-1", environment: "e-1", account: "a-1", install: "i-1" };
const revision = "1".repeat(40);
const at = (minutes: number) => new Date(origin + minutes * minute).toISOString();
const observation = (sample: number, receipt: number) => ({
  receivedAt: at(receipt),
  report: {
    version: "skills.report.v1", scope, epoch: "a".repeat(32), sequence: 1,
    facts: {
      version: "skills.verify.v1", checkedAt: at(sample), revision,
      checkout: { head: revision, detached: false, dirty: false, status: "current", reason: null },
      installed: null, installedReason: "manifest_unavailable", manifestId: null,
    },
  },
} satisfies Observation);
const cycle = (last: Observation) => ({
  committedAt: at(14),
  accounts: [{
    kind: "enrolled", scope, enrollmentSince: at(0), last, collection: "accepted",
    desired: { policy: "ref", current: null, lastResolved: null, failedAt: null, manifestId: null },
    comparison: { relation: "equal", behind: 0, checkout: "current", installed: "unknown" },
    lastComparison: { relation: "equal", behind: 0, checkout: "current", installed: "unknown" },
  }],
} satisfies typeof Cycle.Type);

test("the review's T0 sample expires at T0+28m even when collected at T0+14m", () => {
  const last = observation(0, 14);
  expect(acceptReport(last.report, null, false, origin + 14 * minute)).toBe("accepted");
  expect(publicStatus(cycle(last), origin + 28 * minute)).toMatchObject({
    accounts: [{ ageMs: 28 * minute, freshness: "expired", comparison: { checkout: "unknown" }, lastComparison: { checkout: "current" } }],
  });
  expect(acceptReport(last.report, last, true, origin + 14 * minute)).toBe("replay");
});

test("the accepted 60-second clock skew cannot make a sample newer than receipt or give it negative age", () => {
  const last = observation(1, 0);
  expect(acceptReport(last.report, null, false, origin)).toBe("accepted");
  expect(publicStatus(cycle(last), origin + 15 * minute)).toMatchObject({
    accounts: [{ ageMs: 15 * minute, freshness: "expired", comparison: { checkout: "unknown" } }],
  });
  expect(publicStatus(cycle(last), origin - minute)).toMatchObject({
    accounts: [{ ageMs: 0, freshness: "fresh" }],
  });
});
