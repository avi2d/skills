import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { refusedCommand } from "../../src/dispatcher/pi-bash";

test("a refused command prints the reason verbatim and fails, rather than running or mangling quotes", () => {
  const reason = "Don't run `bun test`; push and read CI's $RESULT instead.";
  const ran = spawnSync("bash", ["-c", refusedCommand(reason)], { encoding: "utf8" });
  expect(ran.status).toBe(126);
  expect(ran.stdout).toBe("");
  expect(ran.stderr).toBe(`${reason}\n`);
});
