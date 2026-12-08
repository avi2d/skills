import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { Report } from "../../src/monitor/report-data";
import { GENERATED_ROOT } from "../lib/generated-root";
import { scratchGitEnv } from "./lib/git";
import { bundleSkillsCli } from "./lib/skills-cli";

let cli: Awaited<ReturnType<typeof bundleSkillsCli>> | undefined;

beforeAll(async () => { cli = await bundleSkillsCli(); });
afterAll(() => cli?.close());

const repo = new URL("../../", import.meta.url).pathname;
const decodeReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const runHook = '"$@"; exit $?';
const sessionTimeline = `
set -eu
"$1" --no-env-file "$2" SessionStart < "$3"
/bin/cp "$SKILLS_LAUNCH_DIR/latest.json" "$5/before-nested.json"
/bin/sh -c '"$@"; exit $?' nested "$1" --no-env-file "$2" SessionStart < "$4"
/bin/cp "$SKILLS_LAUNCH_DIR/latest.json" "$5/after-nested.json"
"$1" --no-env-file "$2" SessionStart < "$4"
`;

const fixture = async (root: string, harness: "claude-code" | "codex") => {
  if (!cli) throw new Error("The Skills CLI bundle is unavailable.");
  const executable = cli.file;
  const dir = join(root, "bundle");
  const home = join(root, "home");
  const state = join(root, "state");
  const account = join(root, "account.toml");
  await cp(join(repo, GENERATED_ROOT, harness, "dispatcher"), dir, { recursive: true });
  await mkdir(home);
  await writeFile(account, `scope = { machine = "m-1", environment = "e-1", account = "a-1", install = "i-1" }
checkout = "${home}"
reference = { kind = "file", path = "${root}/absent.json" }
`, { mode: 0o600 });
  const env = {
    ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, TMPDIR: root, BUN_TMPDIR: root,
    SKILLS_MONITOR_STATE: state, SKILLS_MONITOR_CONFIG: account,
  };
  const $ = new Bun.$.Shell().env(env);
  const entry = join(dir, "index.ts");
  const sessionStart = { hook_event_name: "SessionStart", source: "startup", cwd: home };
  const payload = JSON.stringify({ ...sessionStart, session_id: "shared-native-id" });
  const output = () => $`${process.execPath} --no-env-file ${entry} SessionStart < ${new Blob([payload])}`.text();
  const start = () => $`${process.execPath} --no-env-file ${executable} session run --profile demo -- /bin/sh -c ${runHook} harness ${process.execPath} --no-env-file ${entry} SessionStart < ${new Blob([payload])}`.text();
  const timeline = async () => {
    const startup = join(root, "startup.json");
    const next = join(root, "new-session.json");
    await writeFile(startup, payload);
    await writeFile(next, JSON.stringify({ ...sessionStart, session_id: "another-native-id" }));
    await $`${process.execPath} --no-env-file ${executable} session run --profile demo -- /bin/sh -c ${sessionTimeline} harness ${process.execPath} ${entry} ${startup} ${next} ${root}`.quiet();
  };
  const exitWithUnwritableRecord = () => $`${process.execPath} --no-env-file ${executable} session run --profile demo -- /bin/sh -c 'mkdir "$SKILLS_LAUNCH_DIR/exit.json" && exit 27'`.quiet().nothrow();
  const launchWithoutHook = () => $`${process.execPath} --no-env-file ${executable} session run --profile demo -- true`.text();
  const launchHookThrough = (command: string) => $`${process.execPath} --no-env-file ${executable} session run --profile demo -- ${command} ${process.execPath} --no-env-file ${entry} SessionStart < ${new Blob([payload])}`.quiet().nothrow();
  const report = async () => {
    await $`${process.execPath} --no-env-file ${executable} report`.quiet();
    const exported = await $`${process.execPath} --no-env-file ${executable} export --json`.text();
    expect(exported).not.toContain(root);
    expect(exported).not.toContain("shared-native-id");
    expect(exported).not.toContain("another-native-id");
    expect(exported).not.toContain("process-stamp");
    return decodeReport(exported).sessions ?? [];
  };
  return { output, start, timeline, exitWithUnwritableRecord, launchWithoutHook, launchHookThrough, report, launches: join(state, "launches"), index: join(dir, "dispatch.json") };
};

test("failure to write an exit record does not replace the child exit code", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-session-exit-"));
  try {
    const f = await fixture(root, "codex");
    const result = await f.exitWithUnwritableRecord();
    expect(result.exitCode).toBe(27);
    expect(result.stderr.toString()).toContain("Skills could not record that the command ended.");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const codexPlatforms: Record<string, { pkg: string; triple: string }> = {
  "darwin-arm64": { pkg: "@openai/codex-darwin-arm64", triple: "aarch64-apple-darwin" },
  "darwin-x64": { pkg: "@openai/codex-darwin-x64", triple: "x86_64-apple-darwin" },
  "linux-arm64": { pkg: "@openai/codex-linux-arm64", triple: "aarch64-unknown-linux-musl" },
  "linux-x64": { pkg: "@openai/codex-linux-x64", triple: "x86_64-unknown-linux-musl" },
};

const npmCodexInstall = async (root: string) => {
  const platform = codexPlatforms[`${process.platform}-${process.arch}`] ?? expect.unreachable("Codex publishes no native package here");
  const modules = join(root, "codex-install", "lib", "node_modules");
  const entry = join(modules, "@openai", "codex", "bin", "codex.js");
  const native = join(modules, platform.pkg, "vendor", platform.triple, "bin", "codex");
  await mkdir(join(modules, "@openai", "codex", "bin"), { recursive: true });
  await writeFile(join(modules, "@openai", "codex", "package.json"), JSON.stringify({ name: "@openai/codex", bin: { codex: "bin/codex.js" } }));
  await writeFile(entry, "#!/bin/sh\nexit 99\n", { mode: 0o755 });
  await mkdir(join(modules, platform.pkg, "vendor", platform.triple, "bin"), { recursive: true });
  await writeFile(join(modules, platform.pkg, "package.json"), JSON.stringify({ name: "@openai/codex" }));
  await writeFile(native, `#!/bin/sh\n${runHook}\n`, { mode: 0o755 });
  const linked = join(root, "codex-install", "bin", "codex");
  await mkdir(join(root, "codex-install", "bin"));
  await symlink("../lib/node_modules/@openai/codex/bin/codex.js", linked);
  const shim = join(modules, ".bin", "codex");
  await mkdir(join(modules, ".bin"));
  await writeFile(shim, "#!/bin/sh\n# aube-bin-shim v2 target=../@openai/codex/bin/codex.js\nexit 99\n", { mode: 0o755 });
  return { entry, native, linked, shim, platformPackage: join(modules, platform.pkg) };
};

test("the npm Codex launcher is refused before it registers a launch, and the native Codex it names records a receipt", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-codex-launcher-"));
  try {
    const f = await fixture(root, "codex");
    await writeFile(f.index, JSON.stringify({ harness: "codex", rules: [], profiles: [], hub: [] }));
    const install = await npmCodexInstall(root);
    for (const command of [install.linked, install.shim, install.entry]) {
      const refused = await f.launchHookThrough(command);
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr.toString()).toContain(`Pass the native executable instead: ${install.native}\n`);
      expect(existsSync(f.launches)).toBe(false);
    }
    const launched = await f.launchHookThrough(install.native);
    expect(launched.exitCode).toBe(0);
    const [session, ...others] = await f.report();
    expect(others).toEqual([]);
    const launchId = session?.launchId ?? expect.unreachable("the native launch was not reported");
    expect(session?.initial).toMatchObject({ harness: "codex", event: "SessionStart" });

    await rm(install.platformPackage, { recursive: true });
    const unresolved = await f.launchHookThrough(install.shim);
    expect(unresolved.exitCode).not.toBe(0);
    expect(unresolved.stderr.toString()).toContain("Pass the native codex executable from the @openai/codex platform package instead.");
    expect(await readdir(f.launches)).toEqual([launchId]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const harness of ["claude-code", "codex"] as const) {
  test(`${harness} ignores a nested hook but accepts a new session from the same launched process`, async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "skills-nested-session-"));
    try {
      const f = await fixture(root, harness);
      await writeFile(f.index, JSON.stringify({ harness, rules: [], profiles: [], hub: [] }));
      await f.timeline();
      const before = await readFile(join(root, "before-nested.json"), "utf8");
      expect(await readFile(join(root, "after-nested.json"), "utf8")).toBe(before);
      const [launch] = await f.report();
      expect(launch).toMatchObject({ initial: JSON.parse(before), latest: { harness } });
      expect(launch?.latest?.sessionId).not.toBe(launch?.initial?.sessionId);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test(`${harness} reports the index read by each launch instead of the current file or a replay from another launch`, async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "skills-session-"));
    try {
      const f = await fixture(root, harness);
      const old = JSON.stringify({ harness, rules: [], profiles: [], hub: [] });
      const next = old + "\n";
      await writeFile(f.index, old);
      const unwrapped = await f.output();
      expect(await f.start()).toBe(unwrapped);
      await writeFile(f.index, next);
      expect(await f.start()).toBe(unwrapped);

      const sessions = await f.report();
      const nextLaunch = sessions.find((s) => s.initial?.indexDigest === hash(next));
      const oldLaunch = sessions.find((s) => s.initial?.indexDigest === hash(old));
      expect(sessions).toHaveLength(2);
      expect(oldLaunch?.initial).toMatchObject({ harness, event: "SessionStart", indexDigest: hash(old) });
      expect(nextLaunch?.initial).toMatchObject({ harness, event: "SessionStart", indexDigest: hash(next) });
      expect(oldLaunch?.initial?.sessionId).not.toBe(nextLaunch?.initial?.sessionId);
      expect(sessions.every((s) => s.exitedAt !== null)).toBe(true);

      await f.launchWithoutHook();
      const seen = new Set(sessions.map(({ launchId }) => launchId));
      const thirdId = (await readdir(f.launches)).find((id) => !seen.has(id)) ?? expect.unreachable("a third launch was not registered");
      const firstId = oldLaunch?.launchId ?? expect.unreachable("the first launch has no receipt");
      const receipt = join(f.launches, firstId, "initial.json");
      expect((await stat(receipt)).mode & 0o777).toBe(0o600);
      await writeFile(join(f.launches, thirdId, "latest.json"), await readFile(receipt), { mode: 0o600 });
      expect((await f.report()).find((s) => s.launchId === thirdId)).toMatchObject({ initial: null, latest: null });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}
