import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function processStamp(pid: number | undefined): string | null {
  if (pid === undefined || !Number.isSafeInteger(pid) || pid < 1) return null;
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const end = stat.lastIndexOf(") ");
      const start = end === -1 ? undefined : stat.slice(end + 2).split(" ")[19];
      return start !== undefined && /^\d+$/.test(start) ? `${pid}:${start}` : null;
    } catch {
      return null;
    }
  }
  if (process.platform !== "darwin") return null;
  const { status, stdout } = spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8", env: { LC_ALL: "C", TZ: "UTC" }, timeout: 1000,
  });
  if (status !== 0) return null;
  const start = stdout.trim();
  return start ? `${pid}:${start}` : null;
}
