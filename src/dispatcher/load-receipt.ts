import { createHmac, randomUUID } from "node:crypto";
import { linkSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import type { Harness } from "./harness";
import { processStamp } from "./process-stamp";

const hex256 = /^[0-9a-f]{64}$/;
const launchPattern = /^[0-9a-f]{32}$/;

const keepFirst = (from: string, to: string): void => {
  try {
    linkSync(from, to);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
};

type Load = { harness: Harness; event: string; buildId: string; indexDigest: string; initial: boolean };

export function recordLoad(nativeId: string, { harness, event, buildId, indexDigest, initial }: Load): void {
  const dir = process.env.SKILLS_LAUNCH_DIR;
  if (!dir || !isAbsolute(dir) || !nativeId.trim() || nativeId.length > 1024 || !hex256.test(buildId)) return;
  const launchId = basename(dir);
  if (!launchPattern.test(launchId)) return;
  try {
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) return;
    const pid = harness === "pi" ? process.pid : process.ppid;
    const expected = readFileSync(join(dir, "process-stamp"), "utf8").trim();
    if (!expected.startsWith(`${pid}:`) || processStamp(pid) !== expected) return;
    const key = readFileSync(join(dir, "native-key"), "utf8").trim();
    if (!hex256.test(key)) return;
    const temp = join(dir, randomUUID());
    const receipt = {
      launchId, harness, event, buildId, indexDigest,
      sessionId: createHmac("sha256", key).update(nativeId).digest("hex"),
      observedAt: new Date().toISOString(),
    };
    writeFileSync(temp, JSON.stringify(receipt), { mode: 0o600, flag: "wx" });
    try {
      const binding = join(dir, "binding.json");
      keepFirst(temp, binding);
      const first: unknown = JSON.parse(readFileSync(binding, "utf8"));
      if (!first || typeof first !== "object" || !("harness" in first) || first.harness !== harness) {
        writeFileSync(join(dir, "ambiguous"), "", { mode: 0o600 });
        return;
      }
      if (initial) keepFirst(temp, join(dir, "initial.json"));
      renameSync(temp, join(dir, "latest.json"));
    } finally {
      rmSync(temp, { force: true });
    }
  } catch {
  }
}
