import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO } from "../../src/generate/link";
import { GENERATED_ROOT, HUB } from "../lib/generated-root";

test("a PR created through codemode does not skip the pr-format pull", () => {
  const home = mkdtempSync(join(tmpdir(), "skills-codemode-"));
  try {
    writeFileSync(join(home, "gh-axi"), '#!/bin/sh\nprintf "%s\\n" "$*" > invoked\n', { mode: 0o755 });
    symlinkSync(join(REPO, HUB, "pr-format"), join(home, "pr-format"));
    execFileSync(join(REPO, "node_modules/.bin/pi"), [
      "--offline", "--no-session", "--no-mcp", "--no-context-files", "--no-skills", "--no-extensions",
      "-e", "builtin:codemode", "-e", join(REPO, GENERATED_ROOT, "pi/extension/index.ts"),
      "-e", join(REPO, "tests/fixtures/pr-format-agent.ts"), "--tools", "codemode,bash,read",
      "--provider", "scripted", "--model", "agent", "--print", "Create a pull request.",
    ], {
      cwd: home,
      env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: home, XDG_STATE_HOME: home, TMPDIR: home },
      timeout: 45_000,
    });
    expect(readFileSync(join(home, "invoked"), "utf8")).toBe("pr create\n");
    const log = readFileSync(join(home, "skills/dispatch.log"), "utf8");
    expect(log).toContain("deliver pr-description:");
    expect(log).toContain("pull pr-format: read pr-format/SKILL.md");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 60_000);
