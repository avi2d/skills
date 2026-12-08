import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { Effect, Schema } from "effect";
import { fromStored, Observation } from "../../src/monitor/fleet-data";
import { manifestId, parseManifest, type Manifest } from "../../src/monitor/manifest";
import { trustedManifest } from "../../src/monitor/manifest-cache";
import { formatReport, parseReport, type Report } from "../../src/monitor/report-data";
import { unattributedLoad } from "../../src/monitor/session-data";
import { fetchReference } from "../../src/monitor/trusted-reference";
import { saidBy, valueOf } from "../lib/effect";

const scope = { machine: "m", environment: "e", account: "a", install: "i" };
const checkedAt = "2026-01-01T00:00:00.000Z";
const report = {
  version: "skills.report.v1", scope, epoch: "a".repeat(32), sequence: 1,
  facts: {
    version: "skills.verify.v1", checkedAt, revision: null,
    checkout: { head: null, detached: null, dirty: null, status: "unknown", reason: "checkout_unavailable" },
    installed: null, installedReason: "manifest_unavailable", manifestId: null,
  },
} satisfies Report;
const manifest = {
  version: "skills.manifest.v1", commit: "a".repeat(40), links: [],
  hub: { home: [], target: "hub", members: [] }, merged: [],
  graft: { keys: [], digest: "b".repeat(64) },
  localYaml: { home: "local", target: "local", defaultDigest: "c".repeat(64), graftedDigest: "d".repeat(64) },
} satisfies Manifest;
const dispatcher = { buildId: "e".repeat(64), indexDigest: "f".repeat(64) };
const dispatchers = { pi: dispatcher, "claude-code": dispatcher, codex: dispatcher };

test("v1 report reads preserve the version and reject v2 fields even in stored observations", async () => {
  expect(await valueOf(parseReport(JSON.stringify(report)))).toEqual(report);
  const nested = { report, receivedAt: checkedAt };
  expect(await valueOf(fromStored(Observation)(JSON.stringify(nested)))).toEqual(nested);
  expect(await saidBy(parseReport(JSON.stringify({ ...report, sessions: [] })))).toContain("Expected");
  expect(await saidBy(fromStored(Observation)(JSON.stringify({ ...nested, report: { ...report, sessions: [] } })))).toContain("invalid");
  expect(await valueOf(parseReport(JSON.stringify({ ...report, version: "skills.report.v2", sessions: [] }))))
    .toEqual({ ...report, version: "skills.report.v2", sessions: [] });
});

test("legacy v2 sessions lose the retired ambiguous flag and its load evidence but keep exit facts, and other keys stay rejected", async () => {
  const launchId = "1".repeat(32);
  const receipt = {
    launchId, sessionId: "2".repeat(64), buildId: "3".repeat(64), indexDigest: "4".repeat(64),
    harness: "pi", event: "session_start", observedAt: "2025-12-31T23:30:00.000Z",
  } as const;
  const session = {
    launchId, profile: "demo", startedAt: "2025-12-31T23:00:00.000Z", liveAt: null,
    exitedAt: "2025-12-31T23:45:00.000Z", retiredAt: null, initial: receipt, latest: receipt,
  };
  const current = { ...report, version: "skills.report.v2", sessions: [session] } as const;
  const withSession = (extra: object) => JSON.stringify({ ...current, sessions: [{ ...session, ...extra }] });
  expect(await valueOf(parseReport(JSON.stringify(current)))).toEqual(current);
  expect(JSON.parse(await valueOf(formatReport(current)))).toEqual(current);
  expect(await valueOf(parseReport(withSession({ ambiguous: false })))).toEqual(current);
  const discarded = { ...current, sessions: [{ ...session, initial: null, latest: null, [unattributedLoad]: true }] };
  const legacy = await valueOf(parseReport(withSession({ ambiguous: true })));
  expect(legacy).toEqual(discarded);
  const encoded = await valueOf(formatReport(legacy));
  expect(await valueOf(parseReport(encoded))).toEqual(legacy);
  const stored = await valueOf(fromStored(Observation)(`{"report":${encoded},"receivedAt":"${checkedAt}"}`));
  expect(stored).toEqual({ report: discarded, receivedAt: checkedAt });
  expect(JSON.stringify(stored)).not.toContain("ambiguous");
  expect(await saidBy(parseReport(withSession({ ambiguous: "true" })))).toContain("Expected");
  expect(await saidBy(parseReport(withSession({ binding: true })))).toContain("Expected");
});

test("v1 manifests keep their canonical identity through cache and reference reads", async () => {
  const root = await mkdtemp(join(tmpdir(), "skills-wire-"));
  try {
    const parsed = await valueOf(parseManifest(JSON.stringify(manifest)));
    expect(parsed).toEqual(manifest);
    const canonical = `{"commit":null,"graft":{"digest":"${"b".repeat(64)}","keys":[]},"hub":{"home":[],"members":[],"target":"hub"},"links":[],"localYaml":{"defaultDigest":"${"c".repeat(64)}","graftedDigest":"${"d".repeat(64)}","home":"local","target":"local"},"merged":[],"version":"skills.manifest.v1"}`;
    const expectedId = createHash("sha256").update(canonical).digest("hex");
    expect(await valueOf(manifestId(parsed).pipe(Effect.provide(BunCrypto.layerDigest)))).toBe(expectedId);
    await mkdir(join(root, "skills.manifest.v1"));
    await writeFile(join(root, "skills.manifest.v1", manifest.commit + ".json"), JSON.stringify(manifest));
    expect(await valueOf(trustedManifest({ manifestDir: root, accounts: [] }, join(root, "absent"), root, manifest.commit))).toEqual(manifest);
    const file = join(root, "reference.json");
    const reference = { version: "skills.reference.v1" as const, scope, revision: manifest.commit, manifest };
    await writeFile(file, JSON.stringify(reference));
    expect(await valueOf(fetchReference({ kind: "file", path: file }, scope, join(root, "checkout")))).toEqual(reference);
    expect(await saidBy(parseManifest(JSON.stringify({ ...manifest, dispatchers })))).toContain("Expected");
    const next = { ...manifest, version: "skills.manifest.v2", dispatchers } satisfies Manifest;
    expect(await valueOf(parseManifest(JSON.stringify(next)))).toEqual(next);
    expect(Schema.is(Observation)({ report: { ...report, version: "skills.report.v2", sessions: [] }, receivedAt: checkedAt })).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
