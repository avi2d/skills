import { defineConfig } from "@avi2dg/checks/oxlint";

export default defineConfig({
  effect: {
    excludeFiles: [
      // vitest runs each eval as an async test, and pi loads each extension as a plain async module.
      "evals/**",
      "harness/**",
      // A Dispatcher bundles these for a host that runs without Effect.
      "src/dispatcher/claude-dispatcher.ts",
      "src/dispatcher/codex-dispatcher.ts",
      "src/dispatcher/commit-identity.ts",
      "src/dispatcher/credential-reads.ts",
      "src/dispatcher/dispatch-log.ts",
      "src/dispatcher/dispatch-types.ts",
      "src/dispatcher/dispatch.ts",
      "src/dispatcher/forbid.ts",
      "src/dispatcher/hook-bash.ts",
      "src/dispatcher/hook-harness.ts",
      "src/dispatcher/job-queue.ts",
      "src/dispatcher/load-hook.ts",
      "src/dispatcher/load-receipt.ts",
      "src/dispatcher/model-scope.ts",
      "src/dispatcher/pi-bash.ts",
      "src/dispatcher/pi-dispatcher.ts",
      "src/dispatcher/pi-support.ts",
      "src/dispatcher/pi-placement.ts",
      "src/dispatcher/process-stamp.ts",
      "src/dispatcher/pi-redact.ts",
      "src/dispatcher/project.ts",
      "src/dispatcher/read-index.ts",
      "src/dispatcher/redact.ts",
      "src/dispatcher/rerun.ts",
      "src/dispatcher/rerun-mutation.ts",
      "src/dispatcher/repo-walk.ts",
      "src/dispatcher/run-state.ts",
      "src/dispatcher/shell-vars.ts",
      "src/dispatcher/requested.ts",
      "src/dispatcher/tool-call-fired.ts",
      "src/dispatcher/transcript.ts",
      "src/dispatcher/types.ts",
      // The launcher hands the terminal to the session and exits as the session did, a signal included, which Effect's spawner reports as a failure.
      "src/monitor/session-process.ts",
    ],
  },
  ignorePatterns: ["repos/**", "generated/**", "node_modules/**"],
  overrides: [
    {
      files: ["evals/writing-judges.ts"],
      rules: {
        "eslint/max-lines": ["error", 480],
      },
    },
    {
      files: ["harness/pi/extensions/herdr-model-label.ts"],
      rules: {
        "eslint/max-lines": ["error", 480],
      },
    },
    {
      files: ["src/**/*.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          { object: "Bun", property: "file", message: "read and write through Effect's FileSystem, or node:fs in a module a Dispatcher bundles" },
          { object: "Bun", property: "write", message: "read and write through Effect's FileSystem, or node:fs in a module a Dispatcher bundles" },
          { object: "Bun", property: "spawn", message: "run a process through Effect's ChildProcessSpawner, or node:child_process in a module a Dispatcher bundles" },
          { object: "Bun", property: "spawnSync", message: "run a process through Effect's ChildProcessSpawner, or node:child_process in a module a Dispatcher bundles" },
          { object: "Bun", property: "$", message: "run a process through Effect's ChildProcessSpawner, or node:child_process in a module a Dispatcher bundles" },
        ],
      },
    },
  ],
});
