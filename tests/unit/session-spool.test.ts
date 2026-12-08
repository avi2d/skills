import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSessions } from "../../src/monitor/session-spool";
import { valueOf } from "../lib/effect";

const startedAt = "2026-01-01T00:00:00.000Z";
const sample = "2026-01-01T01:00:00.000Z";
const scopeId = "m/e/a/i";
const id = (n: number) => n.toString(16).padStart(32, "0");

test("retention never deletes an unacknowledged exit, retirement, or unknown-liveness launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-retention-"));
  const launches = join(root, "launches");
  try {
    await mkdir(launches);
    for (let n = 0; n < 68; n += 1) {
      const dir = join(launches, id(n));
      await mkdir(dir);
      await writeFile(join(dir, "launch.json"), JSON.stringify({ launchId: id(n), scopeId, profile: "demo", startedAt }));
      if (n < 66) await writeFile(join(dir, "exit.json"), JSON.stringify({ observedAt: sample }));
      if (n === 67) await writeFile(join(dir, "retired.json"), JSON.stringify({ observedAt: sample }));
    }
    const first = await valueOf(readSessions(root, scopeId, sample));
    expect(first).toHaveLength(64);
    expect(await readdir(launches)).toHaveLength(68);
    expect(first?.find(({ launchId }) => launchId === id(66))).toMatchObject({ exitedAt: null, retiredAt: null });
    const unreported = Array.from({ length: 68 }, (_, n) => id(n)).filter((launchId) => !first?.some((s) => s.launchId === launchId));
    expect(unreported).toHaveLength(4);

    const settled = (first ?? []).filter(({ exitedAt, retiredAt }) => exitedAt !== null || retiredAt !== null)
      .map(({ launchId, exitedAt, retiredAt }) => ({ launchId, exitedAt, retiredAt }));
    const second = await valueOf(readSessions(root, scopeId, sample, settled));
    expect(second).toHaveLength(64);
    expect(await readdir(launches)).toHaveLength(64);
    expect(second?.filter(({ launchId }) => unreported.includes(launchId)).map(({ launchId }) => launchId).sort()).toEqual(unreported.toSorted());
    expect(second?.find(({ launchId }) => launchId === id(67))).toMatchObject({ exitedAt: null, retiredAt: sample });
    expect(await readFile(join(launches, id(67), "retired.json"), "utf8")).toBe(JSON.stringify({ observedAt: sample }));
    const retained = await readdir(launches);
    expect(retained).toContain(id(66));
    expect(retained).toContain(id(67));
    expect((await valueOf(readSessions(root, scopeId, sample)))?.map(({ launchId }) => launchId)).toEqual(second?.map(({ launchId }) => launchId));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
