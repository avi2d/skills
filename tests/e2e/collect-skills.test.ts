import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchGitEnv } from "./lib/git";
import { bundleSkillsCli } from "./lib/skills-cli";

let cli: Awaited<ReturnType<typeof bundleSkillsCli>> | undefined;

beforeAll(async () => { cli = await bundleSkillsCli(); });
afterAll(() => cli?.close());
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
  if (cli === undefined) throw new Error("The Skills CLI bundle is unavailable.");
  const entrypoint = cli.file;
  const call = (dir: string, file: string, args: readonly string[]) =>
    $`${process.execPath} --no-env-file ${entrypoint} ${args}`.env({ ...env, SKILLS_MONITOR_STATE: dir, SKILLS_MONITOR_CONFIG: file }).text();
  const refresh = () => call(reader, fleet, ["refresh"]);
  const report = () => call(writer, account, ["report"]);
  const status = async (): Promise<unknown> => JSON.parse(await call(reader, "no-config", ["status", "--json"]));
  return { checkout, upstream, writer, account, revision, call, refresh, report, status };
};

const withFixture = (check: (setup: Awaited<ReturnType<typeof fixture>>, root: string) => Promise<void>) => async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-collect-"));
  try {
    await check(await fixture(root), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const observations = (status: unknown): unknown =>
  typeof status === "object" && status !== null && "accounts" in status && Array.isArray(status.accounts)
    ? status.accounts.map((row: unknown) => typeof row === "object" && row !== null && "last" in row ? row.last : null)
    : null;

test("export matches direct verification rather than exposing the account's checkout path", withFixture(async (f, root) => {
  await f.refresh();
  await f.report();
  const text = await f.call(f.writer, f.account, ["export", "--json"]);
  const direct: unknown = JSON.parse(await f.call(f.writer, f.account, ["verify", "--json", "--checkout", f.checkout, "--revision", f.revision]));
  expect(text).not.toContain(root);
  expect(JSON.parse(text)).toMatchObject({
    sequence: 1, facts: expect.objectContaining({ ...(typeof direct === "object" && direct), checkedAt: expect.any(String) }),
  });
}));

test("refresh accepts a report even when its peer route is missing", withFixture(async (f) => {
  await f.report();
  await f.refresh();
  expect(await f.status()).toMatchObject({ accounts: [
    {
      collection: "accepted", freshness: "fresh", desired: { current: { revision: f.revision } },
      comparison: { relation: "behind", behind: 1, checkout: "stale", installed: "unknown" },
    },
    { kind: "enrolled", collection: "route_unavailable", last: null, freshness: "unobserved", comparison: { installed: "unknown", checkout: "unknown" } },
  ] });
}));

test("refresh does not renew the receipt time of a replayed report", withFixture(async (f) => {
  await f.report();
  await f.refresh();
  const first = await f.status();
  expect(first).toMatchObject({ accounts: [{ collection: "accepted", last: { receivedAt: expect.any(String) } }, { last: null }] });

  await f.refresh();
  const replay = await f.status();
  expect(replay).toMatchObject({ accounts: [{ collection: "replay" }, { collection: "route_unavailable" }] });
  expect(observations(replay)).toEqual(observations(first));
}));

test("refresh does not substitute the installed HEAD when a local upstream disappears", withFixture(async (f, root) => {
  await f.report();
  await f.refresh();
  await rename(f.upstream, join(root, "offline"));
  await f.refresh();
  expect(await f.status()).toMatchObject({ accounts: [
    { desired: { current: null, lastResolved: { revision: f.revision } }, comparison: { checkout: "unknown", behind: null } },
    { collection: "route_unavailable" },
  ] });
}));
