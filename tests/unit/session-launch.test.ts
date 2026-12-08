import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigProvider, Effect, Schema } from "effect";
import { sessionCommand } from "../../src/monitor/session-launch";
import { Timestamp } from "../../src/monitor/session-data";
import { saidBy, valueOf } from "../lib/effect";

test("neither a spawn throw nor a missing executable leaves an unconfirmed launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-spawn-"));
  try {
    const config = join(root, "account.toml");
    const state = join(root, "state");
    await mkdir(state, { mode: 0o700 });
    await writeFile(config, `scope = { machine = "m", environment = "e", account = "a", install = "i" }
checkout = "${root}"
reference = { kind = "file", path = "${root}/absent" }
`);
    const onAccount = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {
        SKILLS_MONITOR_CONFIG: config, SKILLS_MONITOR_STATE: state,
      } })),
    );
    for (const command of ["skills-no-such-session-executable", "\0"]) {
      expect(await saidBy(onAccount(Effect.scoped(sessionCommand(["run", "--profile", "demo", "--", command])))))
        .toBe("Skills could not start the session command.");
    }
    const launches = await readdir(join(state, "launches"));
    expect(launches).toHaveLength(2);
    for (const id of launches) {
      const dir = join(state, "launches", id);
      const exited = Schema.decodeUnknownSync(Schema.fromJsonString(Timestamp))(await readFile(join(dir, "exit.json"), "utf8"));
      expect(Date.parse(exited.observedAt)).toBeFinite();
      await valueOf(onAccount(sessionCommand(["retire", id])));
      expect(JSON.parse(await readFile(join(dir, "exit.json"), "utf8"))).toEqual(exited);
    }
    const orphan = "f".repeat(32);
    const dir = join(state, "launches", orphan);
    await mkdir(dir);
    await writeFile(join(dir, "launch.json"), JSON.stringify({
      launchId: orphan, scopeId: "m/e/a/i", profile: "demo", startedAt: "2026-01-01T00:00:00.000Z",
    }));
    await valueOf(onAccount(sessionCommand(["retire", orphan])));
    expect((await readdir(dir)).sort()).toEqual(["launch.json", "retired.json"]);
    expect(Schema.is(Timestamp)(JSON.parse(await readFile(join(dir, "retired.json"), "utf8")))).toBe(true);
    const retirement = JSON.stringify({ observedAt: "2026-01-01T00:01:00.000Z" });
    await writeFile(join(dir, "retired.json"), retirement);
    await valueOf(onAccount(sessionCommand(["retire", orphan])));
    expect(await readFile(join(dir, "retired.json"), "utf8")).toBe(retirement);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
