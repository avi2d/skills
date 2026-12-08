import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Report } from "../../src/monitor/report-data";
import { LoadReceipt } from "../../src/monitor/session-data";
import { scratchGitEnv } from "./lib/git";

const cli = new URL("../../src/monitor/skills.ts", import.meta.url).pathname;
const decodeReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));
const decodeReceipt = Schema.decodeUnknownSync(Schema.fromJsonString(LoadReceipt));
const launchId = "1".repeat(32);
const receipt = (digit: string, event: "SessionStart" | "PreToolUse", observedAt: string) => ({
  launchId, sessionId: "2".repeat(64), buildId: digit.repeat(64), indexDigest: digit.repeat(64), harness: "claude-code", event, observedAt,
});

test("a receipt and lease written while verify runs do not make the report show the first load as latest or drop liveness", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "skills-sample-")));
  try {
    const home = join(root, "home");
    const bin = join(root, "bin");
    const state = join(root, "state");
    const dir = join(state, "launches", launchId);
    await mkdir(home);
    await mkdir(bin);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const path of [state, join(state, "launches"), dir]) await chmod(path, 0o700);
    const now = Date.now();
    const before = (ms: number) => new Date(now - ms).toISOString();
    const first = receipt("a", "SessionStart", before(20_000));
    const latest = receipt("b", "PreToolUse", before(2_000));
    await writeFile(join(dir, "launch.json"), JSON.stringify({ launchId, scopeId: "m/e/a/i", profile: "demo", startedAt: before(30_000) }));
    await writeFile(join(dir, "initial.json"), JSON.stringify(first));
    await writeFile(join(dir, "latest.json"), JSON.stringify(latest));
    await writeFile(join(dir, "lease.json"), JSON.stringify({ observedAt: latest.observedAt }));

    const hook = join(root, "hook.ts");
    await writeFile(hook, `import { writeFileSync } from "node:fs";
const observedAt = new Date().toISOString();
writeFileSync(${JSON.stringify(join(dir, "latest.json"))}, JSON.stringify({ ...${JSON.stringify(latest)}, observedAt }));
writeFileSync(${JSON.stringify(join(dir, "lease.json"))}, JSON.stringify({ observedAt }));
`);
    const git = Bun.which("git") ?? expect.unreachable("git is not on PATH");
    const hooked = join(root, "hooked");
    await writeFile(join(bin, "git"), `#!/bin/sh
[ -e '${hooked}' ] || { '${process.execPath}' --no-env-file '${hook}' && : > '${hooked}'; }
exec '${git}' "$@"
`, { mode: 0o755 });
    const account = join(root, "account.toml");
    await writeFile(account, `scope = { machine = "m", environment = "e", account = "a", install = "i" }
checkout = "${home}"
reference = { kind = "file", path = "${root}/absent.json" }
`, { mode: 0o600 });

    await Bun.$`${process.execPath} --no-env-file ${cli} report`.env({
      ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, TMPDIR: root, BUN_TMPDIR: root,
      SKILLS_MONITOR_STATE: state, SKILLS_MONITOR_CONFIG: account, PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    }).quiet();

    expect(await Bun.file(hooked).exists()).toBe(true);
    const written = decodeReceipt(await readFile(join(dir, "latest.json"), "utf8"));
    expect(written.observedAt > latest.observedAt).toBe(true);
    const [session, ...others] = decodeReport(await readFile(join(state, "account-report.json"), "utf8")).sessions ?? [];
    expect(others).toEqual([]);
    expect(session).toMatchObject({ initial: first, latest, liveAt: latest.observedAt, exitedAt: null });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
