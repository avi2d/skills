import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Exit, Schema } from "effect";
import { MAP_PATH, NEEDS_AGENT, NO_ROOM, parseCommand, run } from "../../src/model-pick/model-pick";
import { pickFrom } from "../../src/model-pick/pick";
import { parseRecord } from "../../src/dispatcher/pick-record";
import { chooseRule, type Classify, type Reading } from "../../src/model-pick/rule-choice";
import { DispatchMap, Snapshot } from "../../src/model-pick/schemas";
import { REPO } from "../../src/generate/link";
import { said, saidBy, value, valueOf } from "../lib/effect";

const now = Date.parse("2026-12-10T20:00:00Z");
const later = "2026-12-10T21:00:00Z";

const muse = { model: "opencode-go/muse", effort: "high", floor: 15 };
const terra = { model: "openai/terra", effort: "high" };
const fable = { model: "claude-bridge/fable", effort: "medium", scope: "fable" };
const docs = [muse, terra, fable];

const map = Schema.decodeUnknownSync(DispatchMap)({
  classifier: { model: "typesafe/jev-latest", threshold: 0.6 },
  quota: { command: ["subquo", "read", "--json"], floorPercent: 5 },
  accounts: { "claude-bridge": { subquo: "claude", account: "main" }, openai: { subquo: "codex" }, "opencode-go": { subquo: "opencode-go" } },
  rules: [
    {
      id: "docs",
      when: "Docs work",
      use: docs,
    },
  ],
  default: [{ model: "claude-bridge/opus", effort: "medium" }],
});

const reading = (provider: string, id: string, windows: unknown[], status = "fresh", validUntil: string | null = later) =>
  ({ provider, id, observation: { status, validUntil, windows } });
const window = (id: string, scope: string, percentLeft: number | null, status?: string) =>
  ({ id, scope, percentLeft, ...(status === undefined ? {} : { status }) });
const quota = (...accounts: unknown[]) => Schema.decodeUnknownSync(Snapshot)({ accounts }).accounts;

describe("pickFrom", () => {
  test("skips a candidate under its own floor even when the map's floor is lower", () => {
    const pick = pickFrom(map, quota(reading("opencode-go", "opencode-go", [window("weekly", "all", 10)]), reading("codex", "codex", [window("weekly", "all", 40)])), docs, now);
    expect(pick.picked).toEqual({ model: "openai/terra", effort: "high", account: "codex/codex", percentLeft: 40 });
    expect(pick.skipped).toEqual([{ model: "opencode-go/muse", reason: "opencode-go/opencode-go has 10% left, below 15%" }]);
  });

  test("skips a candidate below the map floor even with no floor of its own", () => {
    const floored = { ...map, quota: { ...map.quota, floorPercent: 10 } };
    const accounts = quota(reading("codex", "codex", [window("weekly", "all", 9)]));
    expect(pickFrom(floored, accounts, [terra], now).picked).toBeNull();
    expect(pickFrom(floored, accounts, [terra], now).skipped).toEqual([
      { model: "openai/terra", reason: "codex/codex has 9% left, below 10%" },
    ]);
  });

  test("counts the lowest window, not the first or the highest", () => {
    const accounts = quota(reading("opencode-go", "opencode-go", [window("rolling", "all", 100), window("weekly", "all", 74), window("monthly", "all", 87)]));
    expect(pickFrom(map, accounts, docs, now).picked?.percentLeft).toBe(74);
  });

  test("ignores another scope's window for a model outside that scope, but counts it for a model inside", () => {
    const accounts = quota(reading("claude", "main", [window("weekly", "all", 60), window("fable-weekly", "fable", 3)]));
    expect(pickFrom(map, accounts, map.default, now).picked?.percentLeft).toBe(60);
    expect(pickFrom(map, accounts, [fable], now).picked).toBeNull();
  });

  test("does not read a window subquo did not return as zero quota", () => {
    const accounts = quota(reading("claude", "main", [window("weekly", "all", 22), window("five-hour", "all", null, "not_returned")]));
    expect(pickFrom(map, accounts, map.default, now).picked?.percentLeft).toBe(22);
  });

  test("refuses a stale or expired reading instead of trusting its old numbers", () => {
    const stale = quota(reading("claude", "main", [window("weekly", "all", 90)], "stale"));
    const expired = quota(reading("claude", "main", [window("weekly", "all", 90)], "fresh", "2026-12-10T19:00:00Z"));
    expect(pickFrom(map, stale, map.default, now).skipped).toEqual([{ model: "claude-bridge/opus", reason: "claude/main is stale" }]);
    expect(pickFrom(map, expired, map.default, now).skipped).toEqual([
      { model: "claude-bridge/opus", reason: "claude/main reading expired at 2026-12-10T19:00:00Z" },
    ]);
  });

  test("matches the claude account by id, not the first claude reading", () => {
    const accounts = quota(reading("claude", "other", [window("weekly", "all", 90)]), reading("claude", "main", [window("weekly", "all", 1)]));
    expect(pickFrom(map, accounts, map.default, now).picked).toBeNull();
  });
});

describe("the dispatch map", () => {
  const base = {
    classifier: { model: "typesafe/jev-latest", threshold: 0.6 },
    quota: { command: ["subquo"], floorPercent: 0 },
    accounts: { openai: { subquo: "codex" } },
    rules: [],
    default: [{ model: "openai/terra" }],
  };
  const decode = Schema.decodeUnknownExit(DispatchMap, { onExcessProperty: "error" });

  test("rejects a misspelt key instead of ignoring it", () => {
    expect(Exit.isFailure(decode({ ...base, defualt: [] }))).toBe(true);
  });

  test("rejects a candidate whose provider has no account", () => {
    expect(String(decode({ ...base, default: [{ model: "anthropic/opus" }] }))).toMatch(/no account for the provider of "anthropic\/opus"/);
  });

  test("rejects a rule named default, which would shadow the default list", () => {
    expect(String(decode({ ...base, rules: [{ id: "default", when: "x", use: [{ model: "openai/terra" }] }] }))).toMatch(/names the default list/);
  });

  test("rejects a threshold above 1, which no confidence could reach", () => {
    expect(Exit.isFailure(decode({ ...base, classifier: { model: "typesafe/jev-latest", threshold: 1.5 } }))).toBe(true);
  });

  test("rejects a repeated rule id", () => {
    const rule = { id: "a", when: "x", use: [{ model: "openai/terra" }] };
    expect(String(decode({ ...base, rules: [rule, rule] }))).toMatch(/the rule id "a" repeats/);
  });

  test("the shipped map holds the quota floor at 10", () => {
    const shipped = Schema.decodeUnknownSync(DispatchMap)(JSON.parse(readFileSync(join(REPO, MAP_PATH), "utf8")));
    expect(shipped.quota.floorPercent).toBe(10);
  });

  test("the shipped map decodes and lists its rules", async () => {
    const { output, code } = await valueOf(run(REPO, { kind: "rules" }));
    expect(code).toBe(0);
    expect(Array.isArray(output) && output.length > 0).toBe(true);
  });
});

const pickedOf = (output: unknown): { model: string; effort: string } | undefined => {
  if (typeof output !== "object" || output === null || !("picked" in output)) return undefined;
  const picked: unknown = output.picked;
  if (typeof picked !== "object" || picked === null) return undefined;
  if (!("model" in picked) || !("effort" in picked)) return undefined;
  if (typeof picked.model !== "string" || typeof picked.effort !== "string") return undefined;
  return { model: picked.model, effort: picked.effort };
};

describe("the model-pick command", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-pick-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const snapshot = (status: "fresh" | "stale") => {
    const file = join(dir, `quota-${status}.json`);
    const accounts = ["claude", "codex", "opencode-go"].map((provider) =>
      reading(provider, provider === "claude" ? "main" : provider, [window("weekly", "all", 100)], status, "2099-01-01T00:00:00Z"));
    writeFileSync(file, JSON.stringify({ version: 1, accounts }));
    return file;
  };

  test("exits with NO_ROOM rather than 0 when no candidate has a usable reading", async () => {
    const { output, code } = await valueOf(run(REPO, { kind: "pick", select: { by: "default" }, quota: snapshot("stale") }));
    expect(code).toBe(NO_ROOM);
    expect(output).toMatchObject({ rule: "default", picked: null });
  });

  test("picks the first default candidate when every account has room, not a later one", async () => {
    const { output, code } = await valueOf(run(REPO, { kind: "pick", select: { by: "default" }, quota: snapshot("fresh") }));
    const shipped = Schema.decodeSync(Schema.fromJsonString(DispatchMap))(await Bun.file(join(REPO, MAP_PATH)).text());
    expect(code).toBe(0);
    expect(output).toMatchObject({ rule: "default", picked: { model: shipped.default[0].model }, skipped: [] });
  });

  test("refuses a rule the map does not hold instead of falling back to the default list", async () => {
    expect(await saidBy(run(REPO, { kind: "pick", select: { by: "rule", rule: "no-such-rule" }, quota: snapshot("fresh") }))).toMatch(/no rule "no-such-rule"/);
  });

  test("names the quota program missing from PATH instead of reporting a bare spawn failure", async () => {
    const repo = join(dir, "repo");
    mkdirSync(join(repo, MAP_PATH, ".."), { recursive: true });
    const shipped = Schema.decodeUnknownSync(DispatchMap)(JSON.parse(readFileSync(join(REPO, MAP_PATH), "utf8")));
    const quotaless = Schema.encodeSync(DispatchMap)({ ...shipped, quota: { command: ["no-such-quota-program", "read"], floorPercent: 0 } });
    writeFileSync(join(repo, MAP_PATH), JSON.stringify(quotaless));
    expect(await saidBy(run(repo, { kind: "pick", select: { by: "default" } }))).toBe("no-such-quota-program read: no-such-quota-program is not on PATH");
  });

  test("reads --rule, --task and --quota and refuses an unknown flag instead of ignoring it", () => {
    expect(value(parseCommand(["pick", "--rule", "docs", "--quota", "q.json"]))).toEqual({ kind: "pick", select: { by: "rule", rule: "docs" }, quota: "q.json" });
    expect(value(parseCommand(["pick", "--task", "fix the typo"]))).toEqual({ kind: "pick", select: { by: "task", task: "fix the typo" } });
    expect(value(parseCommand(["pick"]))).toEqual({ kind: "pick", select: { by: "default" } });
    expect(said(parseCommand(["pick", "--rule", "docs", "--task", "x"]))).toMatch(/give one/);
    expect(value(parseCommand(["rules"]))).toEqual({ kind: "rules" });
    expect(said(parseCommand(["pick", "--model", "x"]))).toMatch(/unknown flag --model/);
    expect(said(parseCommand(["rules", "--rule", "x"]))).toMatch(/usage/);
  });

  test("reads --for-brief alongside the rule flags and refuses it on rules", () => {
    expect(value(parseCommand(["pick", "--rule", "docs", "--for-brief", "t.md"]))).toEqual({
      kind: "pick",
      select: { by: "rule", rule: "docs" },
      recordFor: "t.md",
    });
    expect(said(parseCommand(["rules", "--for-brief", "t.md"]))).toMatch(/usage/);
  });

  test("records the picked model, effort and time beside the brief, and writes nothing without --for-brief", async () => {
    const brief = join(dir, "dispatch-agents", "docs.md");
    const { output, code } = await valueOf(
      run(REPO, { kind: "pick", select: { by: "rule", rule: "docs" }, quota: snapshot("fresh"), recordFor: brief }),
    );
    expect(code).toBe(0);
    const picked = pickedOf(output);
    if (picked === undefined) return expect.unreachable("the pick chose nothing");
    const record = parseRecord(readFileSync(brief + ".pick.json", "utf8"));
    if (record === undefined) return expect.unreachable("the pick wrote no readable record");
    expect(record.model).toBe(picked.model);
    expect(record.effort).toBe(picked.effort);
    expect(Date.now() - record.time).toBeLessThan(60_000);
  });

  test("writes no record without --for-brief and none when no candidate has quota", async () => {
    await valueOf(run(REPO, { kind: "pick", select: { by: "rule", rule: "docs" }, quota: snapshot("fresh") }));
    expect(readdirSync(dir).filter((entry) => entry.endsWith(".pick.json"))).toEqual([]);
    const brief = join(dir, "no-room.md");
    const { code } = await valueOf(
      run(REPO, { kind: "pick", select: { by: "default" }, quota: snapshot("stale"), recordFor: brief }),
    );
    expect(code).toBe(NO_ROOM);
    expect(existsSync(brief + ".pick.json")).toBe(false);
  });
});

const answered = (choice: string, confidence: number, probabilities: Record<string, number>): Reading =>
  ({ kind: "answered", choice, confidence, probabilities });

describe("chooseRule", () => {
  test("hands a choice below the threshold to the agent instead of taking Jev's rule", () => {
    expect(chooseRule(map, answered("docs", 0.55, { docs: 0.58, default: 0.38, x: 0.04 }))).toEqual({
      by: "agent",
      reason: "Jev's confidence 0.55 is below 0.6",
      candidates: [{ rule: "docs", probability: 0.58 }, { rule: "default", probability: 0.38 }],
    });
  });

  test("takes Jev's rule at the threshold rather than only above it", () => {
    expect(chooseRule(map, answered("docs", 0.6, { docs: 0.6 }))).toEqual({ by: "jev", rule: "docs", confidence: 0.6 });
  });

  test("hands the task to the agent when Jev is unavailable rather than failing the command", () => {
    expect(chooseRule(map, { kind: "unavailable", reason: "Provider is not configured: typesafe" }))
      .toEqual({ by: "agent", reason: "Jev unavailable: Provider is not configured: typesafe", candidates: [] });
  });

  test("hands the task to the agent when Jev's label names no rule, even at full confidence", () => {
    expect(chooseRule(map, answered("infra", 1, { infra: 1 }))).toMatchObject({ by: "agent", reason: 'Jev answered "infra", which names no rule' });
  });
});

describe("the model-pick command with --task", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-pick-task-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const roomy = join(dir, "quota.json");
  writeFileSync(roomy, JSON.stringify({
    accounts: ["claude", "codex", "opencode-go"].map((provider) =>
      reading(provider, provider === "claude" ? "main" : provider, [window("weekly", "all", 100)], "fresh", "2099-01-01T00:00:00Z")),
  }));
  const jevSays = (answer: Reading): Classify => () => Effect.succeed(answer);

  test("walks the rule Jev chose above the threshold, not the default list", async () => {
    const { output, code } = await valueOf(run(REPO, { kind: "pick", select: { by: "task", task: "README section" }, quota: roomy }, jevSays(answered("docs", 0.97, { docs: 0.97 }))));
    expect(code).toBe(0);
    expect(output).toMatchObject({ rule: "docs", ruleBy: "jev", confidence: 0.97, picked: { model: expect.any(String) } });
  });

  test("walks the default list when Jev confidently says no rule fits", async () => {
    const { output } = await valueOf(run(REPO, { kind: "pick", select: { by: "task", task: "x" }, quota: roomy }, jevSays(answered("default", 0.9, { default: 0.9 }))));
    expect(output).toMatchObject({ rule: "default", ruleBy: "jev" });
  });

  test("exits with NEEDS_AGENT and reads no quota when Jev is unsure, rather than picking a model", async () => {
    const missing = join(dir, "no-such-quota.json");
    const { output, code } = await valueOf(run(REPO, { kind: "pick", select: { by: "task", task: "x" }, quota: missing }, jevSays(answered("docs", 0.4, { docs: 0.4 }))));
    expect(code).toBe(NEEDS_AGENT);
    expect(output).toMatchObject({ ruleBy: "agent", reason: expect.stringMatching(/confidence 0.4 is below/), candidates: [{ rule: "docs", probability: 0.4 }] });
  });
});
