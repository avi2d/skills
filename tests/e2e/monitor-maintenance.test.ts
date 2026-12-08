import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { scratchGitEnv } from "./lib/git";
import { bundleSkillsCli } from "./lib/skills-cli";

let cli: Awaited<ReturnType<typeof bundleSkillsCli>> | undefined;

beforeAll(async () => { cli = await bundleSkillsCli(); });
afterAll(() => cli?.close());

const start = Date.parse("2026-01-01T00:00:00.000Z");
const minute = 60_000;
const accounts = ["a-1", "a-2"] as const;
type Account = (typeof accounts)[number];
const scopeOf = (account: Account) => `{ machine = "m-1", environment = "e-1", account = "${account}", install = "i-1" }`;
const Statuses = Schema.Struct({ accounts: Schema.Array(Schema.Struct({ status: Schema.String })) });
const decodeStatuses = Schema.decodeUnknownSync(Statuses);

const fixture = async (root: string, maintenanceMinute: number) => {
  if (cli === undefined) throw new Error("The Skills CLI bundle is unavailable.");
  const entrypoint = cli.file;
  const home = join(root, "home");
  const upstream = join(root, "trusted");
  const reader = join(root, "reader");
  const clock = join(root, "clock.js");
  const fleet = join(root, "fleet.toml");
  const writer = (account: Account) => join(root, `writer-${account}`);
  const config = (account: Account) => join(root, `${account}.toml`);
  const checkout = (account: Account) => join(root, `installed-${account}`);
  await mkdir(home);
  await mkdir(upstream);
  const env = { ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, TMPDIR: root, BUN_TMPDIR: root };
  const $ = new Bun.$.Shell().env(env);
  await $`git init -q -b main --object-format=sha1`.cwd(upstream);
  await $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm approved`.cwd(upstream);
  await Promise.all(accounts.map((account) => $`git clone -q --no-local ${upstream} ${checkout(account)}`));
  await writeFile(clock, [
    "const now = Number(process.env.FIXTURE_NOW);",
    "globalThis.Date = new Proxy(Date, {",
    "  construct: (target, args) => Reflect.construct(target, args.length === 0 ? [now] : args),",
    "  get: (target, key) => key === 'now' ? () => now : Reflect.get(target, key),",
    "});",
  ].join("\n"));
  for (const account of accounts) {
    const reference = `${reader}/references/m-1/e-1/${account}/i-1.json`;
    await writeFile(config(account), `scope = ${scopeOf(account)}\ncheckout = "${checkout(account)}"\nreference = { kind = "file", path = "${reference}" }\n`, { mode: 0o600 });
  }
  await writeFile(fleet, [
    `upstream = "${upstream}"`,
    `manifestDir = "${root}"`,
    `maintenanceUntil = "${new Date(start + maintenanceMinute * minute).toISOString()}"`,
    ...accounts.flatMap((account) => [
      "[[accounts]]", `scope = ${scopeOf(account)}`, `route = { kind = "file", path = "${writer(account)}/account-report.json" }`,
    ]),
  ].join("\n"), { mode: 0o600 });
  const call = (n: number, dir: string, file: string, args: readonly string[]) =>
    $`${process.execPath} --no-env-file --preload ${clock} ${entrypoint} ${args}`.env({
      ...env, FIXTURE_NOW: String(start + n * minute), SKILLS_MONITOR_STATE: dir, SKILLS_MONITOR_CONFIG: file,
    }).text();
  const refresh = (n: number) => call(n, reader, fleet, ["refresh"]);
  const report = (n: number, account: Account, blocked: boolean) =>
    call(n, writer(account), config(account), blocked ? ["report", "--blocked", "update_refused_dirty"] : ["report"]);
  const statuses = async (n: number) => decodeStatuses(JSON.parse(await call(n, reader, "no-config", ["status", "--json"]))).accounts.map(({ status }) => status);
  const events = async (n: number): Promise<unknown[]> =>
    (await call(n, reader, "no-config", ["alerts", "--jsonl", "--after", "0"])).split("\n").filter(Boolean).map((line): unknown => JSON.parse(line));
  return { dirty: (account: Account) => writeFile(join(checkout(account), "unsaved.txt"), "edit\n"), clean: (account: Account) => rm(join(checkout(account), "unsaved.txt")), refresh, report, statuses, events };
};

test("maintenanceUntil in fleet.toml opens no alert before its time and then only for the refusal that still stands", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-maintenance-"));
  try {
    const f = await fixture(root, 10);
    await f.refresh(0);
    await Promise.all(accounts.map(async (account) => { await f.dirty(account); await f.report(1, account, true); }));
    await f.refresh(1);
    const [first, firstEvents] = await Promise.all([f.statuses(1), f.events(1)]);
    expect(first).toEqual(["blocked", "blocked"]);
    expect(firstEvents).toEqual([]);

    await f.clean("a-1");
    await Promise.all([f.report(5, "a-1", false), f.report(5, "a-2", true)]);
    await f.refresh(5);
    const [second, secondEvents] = await Promise.all([f.statuses(5), f.events(5)]);
    expect(second[0]).not.toBe("blocked");
    expect(second[1]).toBe("blocked");
    expect(secondEvents).toEqual([]);

    await f.refresh(10);
    expect(await f.events(10)).toMatchObject([
      { type: "open", cause: "update_refused_dirty", scopeId: "m-1/e-1/a-2/i-1", cursor: "collector:1", producerId: "collector" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
