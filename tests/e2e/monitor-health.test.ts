import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundleSkillsCli } from "./lib/skills-cli";

const fixture = async (root: string, entry: string) => {
  const clock = join(root, "clock.ts");
  const fleet = join(root, "fleet.toml");
  const peer = join(root, "health.toml");
  const heartbeat = join(root, "heartbeat.json");
  const collector = join(root, "collector");
  const observer = join(root, "observer");
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  await writeFile(clock, "Date.now = () => Number(process.env.FIXTURE_NOW);");
  await writeFile(fleet, `manifestDir = "${root}"\naccounts = []\n`);
  await writeFile(peer, `collectorId = "collector"\nproducerId = "peer-fixture"\nroute = { kind = "file", path = "${heartbeat}" }\n`);
  const $ = new Bun.$.Shell();
  const call = (n: number, config: string, state: string, args: readonly string[]) =>
    $`${process.execPath} --no-env-file --preload ${clock} ${entry} ${args}`.env({
      ...process.env, HOME: root, XDG_CONFIG_HOME: root, TMPDIR: root, BUN_TMPDIR: root,
      FIXTURE_NOW: String(start + n * 60_000), SKILLS_MONITOR_CONFIG: config, SKILLS_MONITOR_STATE: state,
    }).text();
  const commit = async (n: number) => {
    await call(n, fleet, collector, ["refresh"]);
    await writeFile(heartbeat, await call(n, fleet, collector, ["heartbeat", "--json"]));
  };
  const health = async (n: number, ...flags: string[]): Promise<unknown> => JSON.parse(
    await call(n, peer, observer, ["health", "--json", ...flags]),
  );
  const events = (n: number, after = "0") => call(n, peer, observer, ["alerts", "--jsonl", "--after", after]);
  return { commit, health, events };
};

test("a replayed heartbeat cannot hide a stopped collector or recover its episode", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-health-"));
  const cli = await bundleSkillsCli();
  try {
    const { commit, health, events } = await fixture(root, cli.file);
    await commit(0);
    expect(await health(0, "--record")).toMatchObject({ status: "current" });
    expect(await health(14, "--record")).toMatchObject({ status: "current" });
    expect(await health(15)).toMatchObject({ status: "silent", eventCursor: "peer-fixture:0" });
    expect(await events(15)).toBe("");
    expect(await health(15, "--record")).toMatchObject({ status: "silent", eventCursor: "peer-fixture:1" });
    const opening = await events(15);
    expect(JSON.parse(opening)).toMatchObject({ type: "open", cause: "collector_unavailable", producerId: "peer-fixture" });
    await health(16, "--record");
    expect(await events(16)).toEqual(opening);
    await commit(20);
    expect(await health(20, "--record")).toMatchObject({ status: "current", activeEpisodes: [] });
    expect(JSON.parse(await events(20, "peer-fixture:1"))).toMatchObject({
      type: "recovery", resolution: "heartbeat_advanced", cursor: "peer-fixture:2",
    });
  } finally {
    await Promise.all([cli.close(), rm(root, { recursive: true, force: true })]);
  }
});
