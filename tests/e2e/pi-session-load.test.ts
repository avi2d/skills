import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { LoadReceipt } from "../../src/monitor/session-data";
import { piLoadBundles } from "./lib/pi-load-bundles";
import { bundleSkillsCli } from "./lib/skills-cli";
import { scratchGitEnv } from "./lib/git";

const fixture = new URL("../fixtures/pi-session-load.ts", import.meta.url).pathname;
const checkpoint = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ initial: LoadReceipt, latest: LoadReceipt })));
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

test("Pi reload reads the new generated build without replacing startup evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-pi-load-"));
  const cli = await bundleSkillsCli();
  try {
    const home = join(root, "home");
    await mkdir(home);
    const account = join(root, "account.toml");
    await writeFile(account, `scope = { machine = "m", environment = "e", account = "a", install = "i" }
checkout = "${home}"
reference = { kind = "file", path = "${root}/absent" }
`);
    const { before, after } = await piLoadBundles(root);
    expect(after.buildId).not.toBe(before.buildId);
    const env = {
      ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, TMPDIR: root, BUN_TMPDIR: root,
      SKILLS_MONITOR_CONFIG: account, SKILLS_MONITOR_STATE: join(root, "state"), PI_CODING_AGENT_DIR: join(root, "agent"),
    };
    const $ = new Bun.$.Shell().env(env);
    await $`${process.execPath} --no-env-file ${cli.file} session run --profile demo -- ${process.execPath} --no-env-file ${fixture} ${root} ${before.dir} ${after.dir}`.quiet();
    const startup = checkpoint(await readFile(join(root, "startup.json"), "utf8"));
    const reload = checkpoint(await readFile(join(root, "reload.json"), "utf8"));
    expect(startup.initial).toMatchObject({ event: "session_start", buildId: before.buildId, indexDigest: hash(before.index) });
    expect(reload.initial).toEqual(startup.initial);
    expect(reload.latest).toMatchObject({
      event: "reload", buildId: after.buildId, indexDigest: hash(after.index), sessionId: startup.initial.sessionId,
    });
    const fresh = join(root, "fresh");
    await mkdir(fresh);
    await $`${process.execPath} --no-env-file ${cli.file} session run --profile demo -- ${process.execPath} --no-env-file ${fixture} ${fresh} ${after.dir} ${after.dir}`.quiet();
    const next = checkpoint(await readFile(join(fresh, "startup.json"), "utf8"));
    expect(next.initial).toMatchObject({ event: "session_start", buildId: after.buildId, indexDigest: hash(after.index) });
    expect(next.initial.sessionId).not.toBe(startup.initial.sessionId);
  } finally {
    await cli.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
