import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIN_CHECKOUT_LINE, MAIN_CHECKOUT_REFUSAL, refuseMainCheckoutCommit, refuseMainCheckoutWrite, refusedMainCheckout } from "../../harness/main-checkout/main-checkout";

const root = mkdtempSync(join(tmpdir(), "skills-main-checkout-"));
const ci = process.env.CI;
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "maintenance.auto", GIT_CONFIG_VALUE_0: "false" };

const git = (args: readonly string[], cwd: string): void => {
  const ran = Bun.spawnSync(["git", ...args], { cwd, env: gitEnv });
  if (ran.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
};

const main = join(root, "repo");
mkdirSync(main, { recursive: true });
git(["init", "-q", "-b", "main"], main);
git(["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "base"], main);
const worktree = join(root, "linked");
git(["worktree", "add", worktree], main);
const outside = join(root, "plain");
mkdirSync(outside, { recursive: true });

afterEach(() => {
  if (ci === undefined) delete process.env.CI;
  else process.env.CI = ci;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("refuses a write in the main checkout instead of letting agents share one checkout", () => {
  delete process.env.CI;
  const lines: string[] = [];
  expect(refuseMainCheckoutWrite(join(main, "note.txt"), main, (line) => lines.push(line))).toBe(MAIN_CHECKOUT_REFUSAL);
  expect(lines).toContain(MAIN_CHECKOUT_LINE);
});

test("lets a linked worktree write through instead of mistaking it for the main checkout", () => {
  delete process.env.CI;
  expect(refuseMainCheckoutWrite(join(worktree, "note.txt"), worktree)).toBeUndefined();
});

test("lets a path outside any repository through instead of refusing files git never tracks", () => {
  delete process.env.CI;
  expect(refuseMainCheckoutWrite(join(outside, "note.txt"), outside)).toBeUndefined();
});

test("refuses git commit in the main checkout instead of letting the agent commit there", () => {
  delete process.env.CI;
  const lines: string[] = [];
  expect(refuseMainCheckoutCommit("git commit -m x", main, (line) => lines.push(line))).toBe(MAIN_CHECKOUT_REFUSAL);
  expect(lines).toContain(MAIN_CHECKOUT_LINE);
});

test("lets git commit in a linked worktree through instead of blocking every commit", () => {
  delete process.env.CI;
  expect(refuseMainCheckoutCommit("git commit -m x", worktree)).toBeUndefined();
});

test("lets status and other git commands through instead of blocking the whole git tool", () => {
  delete process.env.CI;
  expect(refuseMainCheckoutCommit("git status", main)).toBeUndefined();
  expect(refuseMainCheckoutCommit("echo git commit", main)).toBeUndefined();
});

test("honours agentWorktree.allowMainCheckout instead of refusing a repository that opted out", () => {
  delete process.env.CI;
  writeFileSync(join(main, ".skills.json"), JSON.stringify({ agentWorktree: { allowMainCheckout: true } }));
  try {
    expect(refuseMainCheckoutWrite(join(main, "note.txt"), main)).toBeUndefined();
    expect(refuseMainCheckoutCommit("git commit -m x", main)).toBeUndefined();
  } finally {
    rmSync(join(main, ".skills.json"), { force: true });
  }
});

test("names a non-boolean allowMainCheckout instead of coercing it", () => {
  delete process.env.CI;
  writeFileSync(join(main, ".skills.json"), JSON.stringify({ agentWorktree: { allowMainCheckout: "yes" } }));
  try {
    const lines: string[] = [];
    expect(refuseMainCheckoutWrite(join(main, "note.txt"), main, (line) => lines.push(line))).toBe(MAIN_CHECKOUT_REFUSAL);
    expect(lines.some((line) => line.includes("agentWorktree.allowMainCheckout must be a boolean"))).toBe(true);
  } finally {
    rmSync(join(main, ".skills.json"), { force: true });
  }
});

test("treats an unreadable settings file as refused instead of opening the main checkout", () => {
  delete process.env.CI;
  writeFileSync(join(main, ".skills.json"), "{broken");
  try {
    expect(refuseMainCheckoutWrite(join(main, "note.txt"), main)).toBe(MAIN_CHECKOUT_REFUSAL);
  } finally {
    rmSync(join(main, ".skills.json"), { force: true });
  }
});

test("stays exempt under CI instead of refusing the checked in run", () => {
  process.env.CI = "true";
  expect(refuseMainCheckoutWrite(join(main, "note.txt"), main)).toBeUndefined();
  expect(refuseMainCheckoutCommit("git commit -m x", main)).toBeUndefined();
});

test("follows cd into a worktree instead of refusing a commit that left the main checkout", () => {
  delete process.env.CI;
  expect(refuseMainCheckoutCommit(`cd ${worktree} && git commit -m x`, main)).toBeUndefined();
});

test("refuses an apply_patch that touches the main checkout instead of checking only the cwd", () => {
  delete process.env.CI;
  const lines: string[] = [];
  const patch = `*** Begin Patch\n*** Update File: ${join(main, "note.txt")}\n@@\n-old\n+new\n*** End Patch`;
  const reply = refusedMainCheckout("PreToolUse", { tool_name: "apply_patch", tool_input: { command: patch }, cwd: outside }, (line) => lines.push(line));
  expect(reply).toContain("permissionDecision");
  expect(reply).toContain("deny");
  expect(lines).toContain(MAIN_CHECKOUT_LINE);
});
