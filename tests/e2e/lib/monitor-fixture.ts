import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scratchGitEnv } from "./git";

const cli = new URL("../../../src/monitor/skills.ts", import.meta.url).pathname;
export const monitorScope = '{ machine = "m-1", environment = "e-1", account = "a-1", install = "i-1" }';

type MonitorFixture = {
  upstream: string; writer: string; reader: string; account: string; reference: string; revision: string;
  commit(message: string): Promise<string>;
  enroll(options?: string, accounts?: string): Promise<void>;
  call(dir: string, config: string, args: readonly string[]): Promise<string>;
  refresh(): Promise<string>;
  report(): Promise<string>;
  status(): Promise<unknown>;
  buildCount(): Promise<number>;
};

export const monitorFixture = async (root: string): Promise<MonitorFixture> => {
  const home = join(root, "home");
  const upstream = join(root, "trusted");
  const checkout = join(root, "installed");
  const writer = join(root, "writer");
  const reader = join(root, "reader");
  const account = join(root, "account.toml");
  const fleet = join(root, "fleet.toml");
  const manifestDir = join(root, "manifests");
  const builds = join(root, "builds.jsonl");
  const reference = join(reader, "references/m-1/e-1/a-1/i-1.json");
  await mkdir(home);
  await mkdir(join(upstream, "src/monitor"), { recursive: true });
  await mkdir(join(upstream, "hub"));
  await writeFile(join(upstream, "hub/.keep"), "");
  await writeFile(join(upstream, "contract"), "approved contract\n");
  await writeFile(join(upstream, "local.yaml"), "fixture\n");
  await writeFile(join(upstream, ".bun-version"), process.versions.bun);
  await writeFile(join(upstream, "package.json"), '{"name":"monitor-fixture","private":true}');
  await writeFile(join(upstream, "src/monitor/build-manifest.ts"), `
import { createHash } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
const hash = (text) => createHash("sha256").update(text).digest("hex");
await appendFile(${JSON.stringify(builds)}, JSON.stringify(process.argv[2]) + "\\n");
console.log(JSON.stringify({
  version: "skills.manifest.v1", commit: process.argv[2],
  links: [{ home: "contract", target: "contract", bytes: { kind: "file", digest: hash(await readFile("contract", "utf8")) } }],
  hub: { home: ["hub"], target: "hub", members: [] },
  merged: [{ home: "settings.json", ownKeys: ["personal"], digest: hash('{"managed":true}') }],
  graft: { keys: [], digest: hash("{}") },
  localYaml: { home: "local.yaml", target: "local.yaml", defaultDigest: hash("fixture\\n"), graftedDigest: hash("fixture\\n") }
}));
`);
  const env = {
    ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, SKILLS_CONFIG: join(home, "config.json"),
    TMPDIR: root, BUN_TMPDIR: root, BUN_INSTALL_CACHE_DIR: join(root, "bun-cache"),
  };
  const $ = new Bun.$.Shell().env(env);
  await $`bun install --ignore-scripts`.cwd(upstream).quiet();
  await $`git init -q -b main --object-format=sha1`.cwd(upstream);
  const commit = async (message: string) => {
    await $`git add .`.cwd(upstream);
    await $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm ${message}`.cwd(upstream);
    return (await $`git rev-parse HEAD`.cwd(upstream).text()).trim();
  };
  const revision = await commit("approved");
  await $`git clone -q --no-local ${upstream} ${checkout}`;
  await writeFile(join(home, "config.json"), "{}");
  await writeFile(join(home, "settings.json"), '{"managed":true,"personal":"private-value"}');
  for (const name of ["contract", "hub", "local.yaml"]) await symlink(join(checkout, name), join(home, name));
  await writeFile(account, `scope = ${monitorScope}\ncheckout = "${checkout}"\nreference = { kind = "file", path = "${reference}" }\n`);
  const enroll = (options = "", accounts = `[[accounts]]\nscope = ${monitorScope}\nroute = { kind = "file", path = "${writer}/account-report.json" }\n`) =>
    writeFile(fleet, `upstream = "${upstream}"\nmanifestDir = "${manifestDir}"\n${options}\n${accounts}`);
  await enroll();
  const call = (dir: string, config: string, args: readonly string[]) =>
    $`${process.execPath} --no-env-file ${cli} ${args}`.env({ ...env, SKILLS_MONITOR_STATE: dir, SKILLS_MONITOR_CONFIG: config }).text();
  const refresh = () => call(reader, fleet, ["refresh"]);
  const report = () => call(writer, account, ["report"]);
  const status = async (): Promise<unknown> => JSON.parse(await call(reader, "no-config", ["status", "--json"]));
  const buildCount = async () => (await readFile(builds, "utf8")).trim().split("\n").length;
  return { upstream, writer, reader, account, reference, revision, commit, enroll, call, refresh, report, status, buildCount };
};
