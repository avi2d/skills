import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readSkillsSettings } from "./project-settings";
import { expandHome, flagDir, program, segments, stripped, texts } from "./shell-commands";

export const MAIN_CHECKOUT_LINE = "main-checkout: refused a main checkout edit";

export const MAIN_CHECKOUT_REFUSAL =
  "Main checkout edits are blocked. Work in a worktree: `git worktree add ../<repo>.worktrees/<task> -b <branch> origin/main`. To allow them, set `agentWorktree.allowMainCheckout` to true in `.skills.json`. CI stays exempt.";

type Note = (line: string) => void;

type HookPayload = { cwd?: string; tool_name?: string; tool_input?: Record<string, unknown> };

function gitOutput(args: readonly string[], cwd: string): string | undefined {
  const ran = spawnSync("git", [...args], { cwd, encoding: "utf8", timeout: 3_000, stdio: ["ignore", "pipe", "ignore"] });
  if (ran.status !== 0) return undefined;
  const out = ran.stdout.trim();
  return out === "" ? undefined : out;
}

function nearestExistingDir(path: string): string {
  let current = path;
  for (;;) {
    if (existsSync(current)) return current;
    const parent = dirname(current);
    if (parent === current) return path;
    current = parent;
  }
}

function probeDirOf(target: string, cwd: string): string {
  const absolute = resolve(cwd, target);
  return nearestExistingDir(dirname(absolute));
}

function mainCheckoutOf(dir: string): boolean {
  const probe = nearestExistingDir(resolve(dir));
  const gitDir = gitOutput(["rev-parse", "--git-dir"], probe);
  const commonDir = gitOutput(["rev-parse", "--git-common-dir"], probe);
  if (gitDir === undefined || commonDir === undefined) return false;
  return resolve(probe, gitDir) === resolve(probe, commonDir);
}

function repoRootOf(dir: string): string | undefined {
  return gitOutput(["rev-parse", "--show-toplevel"], nearestExistingDir(resolve(dir)));
}

function worktreeAllowed(root: string, note?: Note): boolean {
  const read = readSkillsSettings(root);
  if (read === undefined) return false;
  if ("unreadable" in read) {
    note?.(`${read.path}: ${read.unreadable}.`);
    return false;
  }
  return read.settings.agentWorktree.allowMainCheckout;
}

function allowedAt(dir: string, note?: Note): boolean {
  const root = repoRootOf(dir);
  if (root === undefined) return true;
  return worktreeAllowed(root, note);
}

export function refuseMainCheckoutWrite(target: string, cwd: string, note?: Note): string | undefined {
  if (process.env.CI === "true") return undefined;
  const dir = probeDirOf(target, cwd);
  if (!mainCheckoutOf(dir)) return undefined;
  if (allowedAt(dir, note)) return undefined;
  note?.(MAIN_CHECKOUT_LINE);
  return MAIN_CHECKOUT_REFUSAL;
}

function isGitCommit(words: readonly string[]): boolean {
  if (program(words[0] ?? "") !== "git") return false;
  return words.slice(1).some((word) => word === "commit");
}

function hasExplicitGitDir(raw: readonly string[]): boolean {
  return raw.some((word) => word === "--git-dir" || word.startsWith("--git-dir=") || word.startsWith("GIT_DIR="));
}

function movedDir(current: string, bare: readonly string[]): string | undefined {
  const head = program(bare[0] ?? "");
  if (head !== "cd" && head !== "pushd") return undefined;
  const target = bare.slice(1).find((word) => !word.startsWith("-"));
  if (target === undefined || target === "-") return current;
  return resolve(current, expandHome(target));
}

function commitRefusalAt(bare: readonly string[], raw: readonly string[], current: string, note?: Note): string | undefined {
  if (!isGitCommit(bare) || hasExplicitGitDir(raw)) return undefined;
  const effective = flagDir(bare, current, "git");
  if (!mainCheckoutOf(effective) || allowedAt(effective, note)) return undefined;
  note?.(MAIN_CHECKOUT_LINE);
  return MAIN_CHECKOUT_REFUSAL;
}

export function refuseMainCheckoutCommit(command: string, cwd: string, note?: Note): string | undefined {
  if (process.env.CI === "true") return undefined;
  let current = cwd;
  for (const listed of segments(command)) {
    const raw = texts(listed);
    const bare = stripped(raw);
    if (bare.length === 0) continue;
    const moved = movedDir(current, bare);
    if (moved !== undefined) {
      current = moved;
      continue;
    }
    const refusal = commitRefusalAt(bare, raw, current, note);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

const PATCH_HEADER = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/;

function patchPaths(command: string): string[] {
  const paths: string[] = [];
  for (const line of command.split(/\r?\n/)) {
    const match = PATCH_HEADER.exec(line.trim());
    if (match?.[1] !== undefined) paths.push(match[1].trim());
  }
  return paths;
}

function denied(hook: string, refusal: string | undefined): string | undefined {
  return refusal === undefined
    ? undefined
    : JSON.stringify({ hookSpecificOutput: { hookEventName: hook, permissionDecision: "deny", permissionDecisionReason: refusal } });
}

function bashDenial(hook: string, payload: HookPayload, cwd: string, note?: Note): string | undefined {
  const command = payload.tool_input?.command;
  if (typeof command !== "string") return undefined;
  return denied(hook, refuseMainCheckoutCommit(command, cwd, note));
}

function pathDenial(hook: string, payload: HookPayload, cwd: string, note?: Note): string | undefined {
  const path = payload.tool_input?.file_path;
  if (typeof path !== "string") return undefined;
  return denied(hook, refuseMainCheckoutWrite(path, cwd, note));
}

function patchDenial(hook: string, payload: HookPayload, cwd: string, note?: Note): string | undefined {
  const command = payload.tool_input?.command;
  if (typeof command !== "string") return undefined;
  const refused = patchPaths(command).map((path) => refuseMainCheckoutWrite(path, cwd, note)).find((result) => result !== undefined);
  return denied(hook, refused);
}

export function refusedMainCheckout(hook: string, payload: HookPayload, note?: Note): string | undefined {
  if (hook !== "PreToolUse") return undefined;
  const tool = payload.tool_name ?? "";
  const cwd = payload.cwd ?? process.cwd();
  if (tool === "Bash") return bashDenial(hook, payload, cwd, note);
  if (tool === "Write" || tool === "Edit") return pathDenial(hook, payload, cwd, note);
  if (tool === "apply_patch") return patchDenial(hook, payload, cwd, note);
  return undefined;
}
