import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchGitEnv } from "./lib/git";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const cli = new URL("../../src/monitor/skills.ts", import.meta.url).pathname;

test("verify compares revision, managed settings, and the live symlink separately, instead of reporting a clean install or repairing it", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-verify-"));
  try {
    const home = join(root, "home");
    const checkout = join(root, "checkout");
    const config = join(home, "private-config.json");
    const managedLink = join(home, "contract");
    const settings = join(home, "settings.json");
    const reference = join(root, "manifest.json");
    const checkoutContract = join(checkout, "contract");
    const index = join(checkout, ".git/index");
    await mkdir(home);
    await mkdir(checkout);
    await writeFile(checkoutContract, "approved contract\n");
    await symlink(checkoutContract, managedLink);
    await writeFile(settings, '{"managed":true}');
    const env = { ...scratchGitEnv, HOME: home, XDG_CONFIG_HOME: home, SKILLS_CONFIG: config, TMPDIR: root, BUN_TMPDIR: root };
    const $ = new Bun.$.Shell().env(env);
    await $`git init -q --object-format=sha1`.cwd(checkout);
    await $`git add contract`.cwd(checkout);
    await $`git -c user.name=Fixture -c user.email=fixture@example.test commit -qm approved`.cwd(checkout);
    const revision = (await $`git rev-parse HEAD`.cwd(checkout).text()).trim();
    await writeFile(reference, JSON.stringify({
      version: "skills.manifest.v1", commit: revision,
      links: [{ home: "contract", target: "contract", bytes: { kind: "file", digest: sha256("approved contract\n") } }],
      hub: { home: [], target: "hub", members: [] },
      merged: [{ home: "settings.json", ownKeys: ["personal"], digest: sha256('{"managed":true}') }],
      graft: { keys: [], digest: sha256("{}") },
      localYaml: { home: "unused", target: "unused", defaultDigest: sha256(""), graftedDigest: sha256("") },
    }));

    const reads = async (manifest: string): Promise<unknown> => {
      const snapshot = () => Promise.all([readFile(index), readFile(settings), readlink(managedLink), readFile(checkoutContract)]);
      const before = await snapshot();
      const result = await $`${process.execPath} --no-env-file ${cli} verify --json --checkout ${checkout} --revision ${revision} --manifest ${manifest}`.text();
      expect(result).not.toContain(root);
      expect(result).not.toContain("private-value");
      expect(await snapshot()).toEqual(before);
      return JSON.parse(result);
    };

    const clean = {
      checkout: { status: "current", dirty: false },
      installed: { links: [{ link: { status: "current" }, contents: { status: "current" } }], merged: [{ status: "current" }] },
    };
    expect(await reads(reference)).toMatchObject(clean);
    await writeFile(settings, '{"personal":"private-value","managed":true}');
    expect(await reads(reference)).toMatchObject(clean);

    await writeFile(settings, '{"managed":false}');
    expect(await reads(reference)).toMatchObject({
      ...clean, installed: { ...clean.installed, merged: [{ status: "stale", reason: "settings_mismatch" }] },
    });
    await writeFile(settings, '{"managed":true}');
    await unlink(managedLink);
    await symlink(join(home, "missing"), managedLink);
    expect(await reads(reference)).toMatchObject({
      ...clean, installed: { ...clean.installed, links: [{ link: { status: "stale", reason: "wrong_target" } }] },
    });
    await unlink(managedLink);
    await symlink(checkoutContract, managedLink);

    await $`git -c user.name=Fixture -c user.email=fixture@example.test commit --allow-empty -qm later`.cwd(checkout);
    const differentHead = { status: "stale", reason: "revision_mismatch", dirty: false };
    expect(await reads(reference)).toMatchObject({ ...clean, checkout: differentHead });
    expect(await reads(join(root, "absent.json"))).toMatchObject({
      checkout: differentHead, installed: null, manifestId: null, installedReason: "manifest_unavailable",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
