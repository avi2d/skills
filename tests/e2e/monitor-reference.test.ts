import { expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorFixture, monitorScope } from "./lib/monitor-fixture";

test("moving main keeps identical installed expectations current but detects changed content without an account config edit", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-reference-"));
  try {
    const f = await monitorFixture(root);
    const config = await readFile(f.account);
    await f.refresh();
    await f.report();
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{ comparison: { checkout: "current", installed: "current" } }] });
    expect(await f.buildCount()).toBe(1);
    const unchanged = await f.commit("unrelated");
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{
      desired: { current: { revision: unchanged } },
      last: { report: { facts: { revision: f.revision } } },
      comparison: { checkout: "stale", relation: "behind", behind: 1, installed: "current" },
    }] });
    await writeFile(join(f.upstream, "contract"), "changed approved contract\n");
    const changed = await f.commit("changed-content");
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{ comparison: { installed: "unknown" } }] });
    await f.report();
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{
      desired: { current: { revision: changed } },
      comparison: { checkout: "stale", behind: 2, installed: "stale" },
      last: { report: { facts: { installed: { links: [{ contents: { status: "stale", reason: "bytes_mismatch" } }] } } } },
    }] });
    expect(await f.buildCount()).toBe(3);
    expect(await readFile(f.account)).toEqual(config);
    const exported = await f.call(f.writer, f.account, ["export", "--json"]);
    expect(exported).not.toContain(root);
    expect(exported).not.toContain("private-value");
    expect(exported).not.toContain("approved contract");
    const reference: unknown = JSON.parse(await f.call(f.reader, "no-config", ["reference", "--json", "--scope", "m-1/e-1/a-1/i-1"]));
    expect(reference).toMatchObject({ scope: { machine: "m-1" }, revision: changed });
    const denied = await f.call(f.reader, "no-config", ["reference", "--json", "--scope", "m-2/e-1/a-1/i-1"]).then(() => false, () => true);
    expect(denied).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

test("a v1 pin does not get a v2 reference it cannot read, and needs no moving ref", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-pins-"));
  try {
    const f = await monitorFixture(root);
    await f.commit("unrelated");
    await f.enroll('ref = "refs/heads/absent"', `[[accounts]]
scope = ${monitorScope}
pin = "${f.revision}"
route = { kind = "file", path = "${f.writer}/account-report.json" }
[[accounts]]
scope = { machine = "m-2", environment = "e-1", account = "a-1", install = "i-1" }
pin = "${f.revision}"
route = { kind = "file", path = "${root}/absent.json" }
[[accounts]]
scope = { machine = "m-3", environment = "e-1", account = "a-1", install = "i-1" }
excluded = true
`);
    await f.refresh();
    await f.report();
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [
      { kind: "enrolled", desired: { policy: "pin", current: { revision: f.revision } }, comparison: { checkout: "current", installed: "current" } },
      { kind: "enrolled", freshness: "unobserved", collection: "route_unavailable", last: null, comparison: { checkout: "unknown", installed: "unknown" } },
      { kind: "not_monitored", scope: { machine: "m-3" } },
    ] });
    const reference: unknown = JSON.parse(await f.call(f.reader, "no-config", ["reference", "--json", "--scope", "m-2/e-1/a-1/i-1"]));
    expect(reference).toMatchObject({
      version: "skills.reference.v1", scope: { machine: "m-2" }, revision: f.revision,
      manifest: { version: "skills.manifest.v1", commit: f.revision },
    });
    expect(reference).not.toHaveProperty("settled");
    expect(await f.buildCount()).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

test("a manifest build failure keeps proven Git lag visible and a missing reference cannot report healthy content", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-build-failure-"));
  try {
    const f = await monitorFixture(root);
    await f.refresh();
    await f.report();
    await writeFile(join(f.upstream, "src/monitor/build-manifest.ts"), 'process.exit(1);\n');
    const failed = await f.commit("broken-builder");
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{
      desired: { current: { revision: failed }, manifestId: null },
      comparison: { checkout: "stale", behind: 1, installed: "unknown" },
    }] });
    await f.report();
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{
      last: { report: { facts: { revision: failed, installed: null, manifestId: null } } }, comparison: { installed: "unknown" },
    }] });
    await rm(f.reference);
    await f.report();
    const exported: unknown = JSON.parse(await f.call(f.writer, f.account, ["export", "--json"]));
    expect(exported).toMatchObject({ facts: { revision: null, checkout: { status: "unknown" }, installed: null } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);

test("an upstream outage keeps the last resolved reference published and reports installed findings as dated history", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "skills-outage-"));
  try {
    const f = await monitorFixture(root);
    await f.refresh();
    await f.report();
    await f.refresh();
    await rename(f.upstream, join(root, "offline"));
    await f.refresh();
    await f.report();
    await f.refresh();
    expect(await f.status()).toMatchObject({ accounts: [{
      desired: { current: null, lastResolved: { revision: f.revision }, failedAt: expect.any(String) },
      comparison: { checkout: "unknown", installed: "unknown" },
      lastComparison: { checkout: "current", installed: "current" },
      last: { report: { facts: { revision: f.revision, installed: expect.anything() } } },
    }] });
    const reference: unknown = JSON.parse(await f.call(f.reader, "no-config", ["reference", "--json", "--scope", "m-1/e-1/a-1/i-1"]));
    expect(reference).toMatchObject({ revision: f.revision, manifest: { commit: f.revision } });
    expect(await f.buildCount()).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
