import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutsUnder } from "../../src/linear/checkouts";
import { valueOf } from "../lib/effect";
import { scratchGitEnv } from "./lib/git";

const projects = mkdtempSync(join(tmpdir(), "linear-checkouts-"));

afterAll(() => rmSync(projects, { recursive: true, force: true }));

const clone = async (name: string, origin?: string): Promise<string> => {
  const path = join(projects, name);
  mkdirSync(path);
  await Bun.$`git init -q`.cwd(path).env(scratchGitEnv);
  if (origin !== undefined) await Bun.$`git remote add origin ${origin}`.cwd(path).env(scratchGitEnv);
  return path;
};

describe("checkouts under a folder", () => {
  test("two clones of one repository by ssh and https are both found rather than one hiding the other", async () => {
    const mobile = await clone("mobile", "git@github.com:acme/mobile.git");
    const second = await clone("mobile-second", "https://github.com/acme/mobile");
    const web = await clone("web", "https://gitlab.example.com/web/site.git");
    await clone("no-origin");
    mkdirSync(join(projects, "notes"));
    writeFileSync(join(projects, "todo.md"), "");
    symlinkSync(mobile, join(projects, "mobile-link"));

    const checkouts = await valueOf(checkoutsUnder(projects));

    expect(Object.fromEntries(checkouts)).toEqual({
      "github.com/acme/mobile": [mobile, second],
      "gitlab.example.com/web/site": [web],
    });
  });

  test("an absent folder has no checkouts rather than failing the issue list", async () => {
    expect((await valueOf(checkoutsUnder(join(projects, "absent")))).size).toBe(0);
  });
});
