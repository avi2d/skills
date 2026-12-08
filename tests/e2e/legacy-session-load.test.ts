import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Report } from "../../src/monitor/report-data";
import { monitorFixture } from "./lib/monitor-fixture";

test("a live legacy launch with unattributed receipts never opens or clears a missing receipt alert", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-legacy-load-"));
  try {
    const f = await monitorFixture(root);
    await f.report();
    const path = join(f.writer, "account-report.json");
    const base = Schema.decodeSync(Schema.fromJsonString(Report))(await readFile(path, "utf8"));
    const since = Date.parse(base.facts.checkedAt) - 16 * 60_000;
    const launch = {
      profile: "demo", startedAt: new Date(since).toISOString(), liveAt: base.facts.checkedAt,
      exitedAt: null, retiredAt: null,
    };
    const legacyId = "1".repeat(32);
    const missingId = "2".repeat(32);
    const receipt = {
      launchId: legacyId, sessionId: "3".repeat(64), buildId: "4".repeat(64), indexDigest: "5".repeat(64),
      harness: "pi", event: "session_start", observedAt: new Date(since + 1000).toISOString(),
    };
    const legacy = { ...launch, launchId: legacyId, ambiguous: true, initial: receipt, latest: receipt };
    const missing = { ...launch, launchId: missingId, initial: null, latest: null };
    const publish = async (sequence: number, checkedAt: string, sessions: readonly (typeof legacy | typeof missing)[]) => {
      await writeFile(path, JSON.stringify({ ...base, sequence, facts: { ...base.facts, checkedAt }, sessions }));
      await f.refresh();
    };
    const alerts = async () => (await f.call(f.reader, "no-config", ["alerts", "--jsonl", "--after", "0"]))
      .split("\n").filter(Boolean).map((line): unknown => JSON.parse(line));
    const assertUnknown = async (id: string) => {
      expect(await f.status()).toMatchObject({ accounts: [{ sessions: expect.arrayContaining([
        expect.objectContaining({
          launchId: id, liveness: "active",
          loaded: { status: "unknown", reasonCodes: ["load_unattributed"], initial: null, latest: null },
        }),
      ]) }] });
    };

    await publish(1, base.facts.checkedAt, [legacy, missing]);
    await assertUnknown(legacyId);
    const opened = await alerts();
    expect(opened).toMatchObject([{ scopeId: `sessions/m-1/e-1/a-1/i-1/${missingId}`, cause: "receipt_missing", type: "open" }]);

    await f.refresh();
    await assertUnknown(legacyId);
    expect(await alerts()).toEqual(opened);

    const checkedAt = new Date().toISOString();
    const movedReceipt = { ...receipt, launchId: missingId };
    await publish(2, checkedAt, [
      { ...legacy, liveAt: checkedAt },
      { ...missing, liveAt: checkedAt, ambiguous: true, initial: movedReceipt, latest: movedReceipt },
    ]);
    await assertUnknown(missingId);
    expect(await alerts()).toEqual(opened);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
