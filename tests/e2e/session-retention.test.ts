import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Report } from "../../src/monitor/report-data";
import { MAX_LAUNCHES, Settlement } from "../../src/monitor/session-data";
import { monitorFixture } from "./lib/monitor-fixture";

const reference = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  version: Schema.Literal("skills.reference.v2"), settled: Schema.Array(Settlement),
})));
const report = Schema.decodeUnknownSync(Schema.fromJsonString(Report));

test("a replay does not erase terminal acknowledgements before the next account report", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-terminal-"));
  try {
    const f = await monitorFixture(root);
    const launches = join(f.writer, "launches");
    await mkdir(launches, { recursive: true, mode: 0o700 });
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const observedAt = new Date(Date.now() - 30_000).toISOString();
    for (let n = 0; n < MAX_LAUNCHES + 2; n += 1) {
      const launchId = n.toString(16).padStart(32, "0");
      const dir = join(launches, launchId);
      await mkdir(dir);
      await writeFile(join(dir, "launch.json"), JSON.stringify({
        launchId, scopeId: "m-1/e-1/a-1/i-1", profile: "demo", startedAt,
      }));
      await writeFile(join(dir, "exit.json"), JSON.stringify({ observedAt }));
    }
    await f.report();
    expect(await readdir(launches)).toHaveLength(MAX_LAUNCHES + 2);
    const first = report(await readFile(join(f.writer, "account-report.json"), "utf8")).sessions ?? [];
    expect(first).toHaveLength(MAX_LAUNCHES);
    await f.refresh();
    const acknowledged = reference(await readFile(f.reference, "utf8"));
    expect(acknowledged.settled.map(({ launchId }) => launchId).sort()).toEqual(first.map(({ launchId }) => launchId).sort());
    await f.refresh();
    expect(reference(await readFile(f.reference, "utf8"))).toEqual(acknowledged);
    await f.report();
    const second = report(await readFile(join(f.writer, "account-report.json"), "utf8")).sessions ?? [];
    const before = new Set(first.map(({ launchId }) => launchId));
    expect(second.filter(({ launchId }) => !before.has(launchId))).toHaveLength(2);
    expect(await readdir(launches)).toHaveLength(MAX_LAUNCHES);
    const retained = new Set(await readdir(launches));
    for (const old of first.filter(({ launchId }) => !retained.has(launchId))) {
      expect(acknowledged.settled).toContainEqual({ launchId: old.launchId, exitedAt: old.exitedAt, retiredAt: null });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
