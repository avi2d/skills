import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchGitEnv } from "./lib/git";
import { bundleSkillsCli } from "./lib/skills-cli";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
let cli: Awaited<ReturnType<typeof bundleSkillsCli>> | undefined;

beforeAll(async () => { cli = await bundleSkillsCli(); });
afterAll(() => cli?.close());

const createFixture = async (root: string) => {
  const home = join(root, "home");
  const checkout = join(root, "checkout");
  const config = join(home, "private-config.json");
  const managedLink = join(home, "contract");
  const settings = join(home, "settings.json");
  const reference = join(root, "manifest.json");
  const checkoutContract = join(checkout, "contract");
  const index = join(checkout, ".git/index");
  const checkoutDispatcher = join(checkout, "dispatcher");
  const dispatcherLink = join(home, "dispatcher");
  const dispatchIndex = join(checkoutDispatcher, "dispatch.json");
  await mkdir(home);
  await mkdir(checkout);
  await mkdir(checkoutDispatcher);
  await writeFile(checkoutContract, "approved contract\n");
  await writeFile(join(checkoutDispatcher, "index.ts"), "export {};\n");
  await writeFile(dispatchIndex, '{"rules":[]}');
  await symlink(checkoutContract, managedLink);
  await symlink(checkoutDispatcher, dispatcherLink);
  await writeFile(settings, '{"managed":true}');
  const env = { ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, SKILLS_CONFIG: config, TMPDIR: root, BUN_TMPDIR: root };
  const $ = new Bun.$.Shell().env(env);
  await $`git init -q --object-format=sha1`.cwd(checkout);
  await $`git add contract dispatcher`.cwd(checkout);
  await $`git -c user.name=Fixture -c user.email=fixture@example.test commit -qm approved`.cwd(checkout);
  const revision = (await $`git rev-parse HEAD`.cwd(checkout).text()).trim();
  await writeFile(reference, JSON.stringify({
    version: "skills.manifest.v1", commit: revision,
    links: [
      { home: "contract", target: "contract", bytes: { kind: "file", digest: sha256("approved contract\n") } },
      { home: "dispatcher", target: "dispatcher", bytes: { kind: "tree", files: { "index.ts": sha256("export {};\n"), "dispatch.json": sha256('{"rules":[]}') } } },
    ],
    hub: { home: [], target: "hub", members: [] },
    merged: [{ home: "settings.json", ownKeys: ["personal"], digest: sha256('{"managed":true}') }],
    graft: { keys: [], digest: sha256("{}") },
    localYaml: { home: "unused", target: "unused", defaultDigest: sha256(""), graftedDigest: sha256("") },
  }));
  if (cli === undefined) throw new Error("The Skills CLI bundle is unavailable.");
  const entrypoint = cli.file;
  const observe = async (manifest = reference): Promise<unknown> => {
    const snapshot = () => Promise.all([readFile(index), readFile(settings), readlink(managedLink), readFile(checkoutContract), readFile(dispatchIndex)]);
    const before = await snapshot();
    const result = await $`${process.execPath} --no-env-file ${entrypoint} verify --json --checkout ${checkout} --revision ${revision} --manifest ${manifest}`.text();
    expect(result).not.toContain(root);
    expect(result).not.toContain("private-value");
    expect(await snapshot()).toEqual(before);
    return JSON.parse(result);
  };
  const commitLater = () => $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm later`.cwd(checkout);
  return { home, managedLink, settings, checkoutDispatcher, dispatcherLink, dispatchIndex, observe, commitLater };
};

const withInstallation = (check: (installation: Awaited<ReturnType<typeof createFixture>>, root: string) => Promise<void>) => async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-verify-"));
  try {
    await check(await createFixture(root), root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const currentLink = { link: { status: "current" }, contents: { status: "current" } };
const clean = {
  checkout: { status: "current", dirty: false },
  installed: { links: [currentLink, currentLink], merged: [{ status: "current" }] },
};

test("verify ignores a personal setting but detects a changed managed key without rewriting it", withInstallation(async ({ settings, observe }) => {
  expect(await observe()).toMatchObject(clean);
  await writeFile(settings, '{"personal":"private-value","managed":true}');
  expect(await observe()).toMatchObject(clean);

  await writeFile(settings, '{"managed":false}');
  expect(await observe()).toMatchObject({
    ...clean, installed: { ...clean.installed, merged: [{ status: "stale", reason: "settings_mismatch" }] },
  });
}));

test("verify distinguishes a wrong link target, a missing link, and changed Dispatcher bytes", withInstallation(async (f) => {
  const target = await readlink(f.managedLink);
  await unlink(f.managedLink);
  await symlink(join(f.home, "missing"), f.managedLink);
  expect(await f.observe()).toMatchObject({
    ...clean, installed: { ...clean.installed, links: [{ link: { status: "stale", reason: "wrong_target" } }, currentLink] },
  });
  await unlink(f.managedLink);
  await symlink(target, f.managedLink);

  await unlink(f.dispatcherLink);
  expect(await f.observe()).toMatchObject({
    ...clean, installed: { ...clean.installed, links: [currentLink, { link: { status: "stale", reason: "missing" } }] },
  });
  await symlink(f.checkoutDispatcher, f.dispatcherLink);
  await writeFile(f.dispatchIndex, '{"rules":["changed"]}');
  expect(await f.observe()).toMatchObject({
    ...clean, checkout: { status: "current", dirty: true },
    installed: { ...clean.installed, links: [currentLink, { link: { status: "current" }, contents: { status: "stale", reason: "bytes_mismatch" } }] },
  });
}));

test("verify reports a different revision even when installed bytes match or the manifest is absent", withInstallation(async ({ commitLater, observe }, root) => {
  await commitLater();
  const differentHead = { status: "stale", reason: "revision_mismatch", dirty: false };
  expect(await observe()).toMatchObject({ ...clean, checkout: differentHead });
  expect(await observe(join(root, "absent.json"))).toMatchObject({
    checkout: differentHead, installed: null, manifestId: null, installedReason: "manifest_unavailable",
  });
}));
