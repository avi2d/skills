import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_FILE } from "../../src/dispatcher/project";
import { scratchGitEnv } from "./lib/git";

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=scratch", "-c", "user.email=scratch@example.com", ...args], {
    cwd,
    env: scratchGitEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

export function declaringRepo(parent: string, project: string): string {
  const dir = join(realpathSync(parent), "declaring");
  git(parent, "init", "-q", dir);
  writeFileSync(join(dir, PROJECT_FILE), project);
  return dir;
}
