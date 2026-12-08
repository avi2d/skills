import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchGitEnv } from "./lib/git";

const cli = new URL("../../src/monitor/skills.ts", import.meta.url).pathname;
const spawnTimeoutMs = 60_000;
const scope = '{ machine = "m-1", environment = "e-1", account = "a-1", install = "i-1" }';

const fixture = async (root: string) => {
  const home = join(root, "home");
  const checkout = join(root, "installed");
  const upstream = join(root, "trusted");
  const writer = join(root, "writer");
  const reader = join(root, "reader");
  const account = join(root, "account.toml");
  const fleet = join(root, "fleet.toml");
  await mkdir(home);
  await mkdir(upstream);
  const env = { ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, TMPDIR: root, BUN_TMPDIR: root };
  const $ = new Bun.$.Shell().env(env);
  await $`git init -q -b main --object-format=sha1`.cwd(upstream);
  await $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm base`.cwd(upstream);
  await $`git clone -q --no-local ${upstream} ${checkout}`;
  await $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm approved`.cwd(upstream);
  const revision = (await $`git rev-parse HEAD`.cwd(upstream).text()).trim();
  await writeFile(account, `scope = ${scope}\ncheckout = "${checkout}"\nreference = { kind = "file", path = "${reader}/references/m-1/e-1/a-1/i-1.json" }\n`, { mode: 0o600 });
  await writeFile(fleet, `upstream = "${upstream}"
manifestDir = "${root}"
[[accounts]]
scope = ${scope}
route = { kind = "file", path = "${writer}/account-report.json" }
[[accounts]]
scope = { machine = "m-2", environment = "e-1", account = "a-1", install = "i-1" }
route = { kind = "file", path = "${root}/absent.json" }
`, { mode: 0o600 });
  const call = (dir: string, file: string, args: readonly string[]) =>
    $`${process.execPath} --no-env-file ${cli} ${args}`.env({ ...env, SKILLS_MONITOR_STATE: dir, SKILLS_MONITOR_CONFIG: file }).text();
  return { checkout, upstream, writer, reader, account, fleet, revision, call };
};

test("a replay does not renew receipt time, a missing route does not erase its peer, and a failed upstream cannot be replaced by the installed HEAD", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-collect-"));
  try {
    const { checkout, upstream, writer, reader, account, fleet, revision, call } = await fixture(root);
    await call(reader, fleet, ["refresh"]);
    await call(writer, account, ["report"]);
    const text = await call(writer, account, ["export", "--json"]);
    const direct: unknown = JSON.parse(await call(writer, account, ["verify", "--json", "--checkout", checkout, "--revision", revision]));
    expect(text).not.toContain(root);
    expect(JSON.parse(text)).toMatchObject({
      sequence: 1, facts: expect.objectContaining({ ...(typeof direct === "object" && direct), checkedAt: expect.any(String) }),
    });

    await call(reader, fleet, ["refresh"]);
    const status = async (): Promise<unknown> => JSON.parse(await call(reader, "no-config", ["status", "--json"]));
    const observed = {
      collection: "accepted", freshness: "fresh",
      desired: { current: { revision } },
      comparison: { relation: "behind", behind: 1, checkout: "stale", installed: "unknown" },
    };
    const first = await status();
    expect(first).toMatchObject({ accounts: [observed, { kind: "enrolled", collection: "route_unavailable", last: null, freshness: "unobserved", comparison: { installed: "unknown", checkout: "unknown" } }] });

    await call(reader, fleet, ["refresh"]);
    const replay = await status();
    expect(replay).toMatchObject({ accounts: [{ ...observed, collection: "replay" }, { collection: "route_unavailable" }] });
    const last = (value: unknown): unknown => typeof value === "object" && value !== null && "accounts" in value &&
      Array.isArray(value.accounts) ? value.accounts.map((row: unknown) => typeof row === "object" && row !== null && "last" in row ? row.last : null) : null;
    expect(last(replay)).toEqual(last(first));

    await rename(upstream, join(root, "offline"));
    await call(reader, fleet, ["refresh"]);
    expect(await status()).toMatchObject({ accounts: [
      { desired: { current: null, lastResolved: { revision } }, comparison: { checkout: "unknown", behind: null } },
      { collection: "route_unavailable" },
    ] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, { timeout: spawnTimeoutMs });
