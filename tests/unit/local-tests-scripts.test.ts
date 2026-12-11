import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runsTests } from "../../harness/local-tests/local-tests";

const root = mkdtempSync(join(tmpdir(), "skills-local-tests-scripts-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function repo(name: string, files: Record<string, string>): string {
  const dir = join(root, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const scripts = repo("scripts", {
  "run.sh": "#!/bin/sh\nset -e\nbun test\n",
  "outer.sh": "#!/usr/bin/env bash\n./scripts/inner.sh\n",
  "scripts/inner.sh": "run() {\n  npx vitest run\n}\nrun\n",
  "loop.sh": "./loop.sh\n",
  "build.sh": "#!/bin/sh\ntsc --noEmit\n",
  "tool.py": "#!/usr/bin/env python3\nimport subprocess\n",
});

test.each(["sh ./run.sh", "./run.sh", "bash run.sh", "bash -e run.sh", "source ./run.sh", ". run.sh", "exec ./run.sh"])(
  "reads the shell script %s runs instead of letting a script file hide its test command",
  (command) => expect(runsTests(command, scripts)).toBe(true),
);

test("follows one script into the next instead of reading only the first file", () => {
  expect(runsTests("./outer.sh", scripts)).toBe(true);
});

test.each(["./build.sh", "./loop.sh", "./tool.py", "./missing.sh"])(
  "leaves %s available instead of refusing every script, looping or reading a non-shell file",
  (command) => expect(runsTests(command, scripts)).toBe(false),
);

const make = repo("make", {
  Makefile: "VAR := 1\n.PHONY: all verify ci\nall: build\nbuild:\n\ttsc\nverify: lint unit\nlint:\n\t@oxlint\nunit:\n\t$(MAKE) -C sub go\nci: ; bun test\n",
  "sub/Makefile": "go:\n\tpytest -q\n",
});

test.each(["make verify", "make ci", "make -C sub go", "make test", "make check", "make unit-test"])(
  "refuses %s instead of trusting a make target that reaches a test runner",
  (command) => expect(runsTests(command, make)).toBe(true),
);

test.each(["make", "make lint", "make build"])(
  "leaves %s available instead of refusing every make target",
  (command) => expect(runsTests(command, make)).toBe(false),
);

test.each([
  "rspec", "phpunit", "ctest", "tox", "nox",
  "mvn test", "mvn package", "./mvnw verify", "./gradlew build", "gradle integrationTest",
  "dotnet test", "swift test", "mix test", "just test", "task test:unit", "rake test", "mise run test",
  "cargo nextest run", "zig build test", "sbt testOnly x",
])("refuses %s instead of passing a runner the Dispatcher did not know", (command) => {
  expect(runsTests(command, root)).toBe(true);
});

test.each(["mvn compile", "mvn package -DskipTests", "gradle build -x test", "dotnet build", "swift build", "just lint", "mise install", "cargo build"])(
  "leaves %s available instead of refusing a build that skips tests",
  (command) => expect(runsTests(command, root)).toBe(false),
);
