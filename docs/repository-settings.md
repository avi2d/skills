---
kind: reference
---
# Repository settings

The Dispatcher reads `.skills.json` at the repository root for Rule switches, agent test settings, and worktree settings.
The file is optional.
It holds JSON because the Dispatcher reads it on shell calls without running repository code.

## Keys

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `$schema` | string | none | Gives your editor a path or URL to the JSON Schema. |
| `agentTests` | object | `{}` | Groups settings for test commands. |
| `agentTests.allowLocal` | boolean | `false` | Lets agents run the whole test suite locally when `true`, not only tests narrowed to their task. |
| `agentTests.testCommands` | array of strings | `[]` | Adds runner executable names to recognise in commands, wrappers, and package scripts. |
| `agentTests.testScripts` | array of strings | `[]` | Lists globs for script paths that start tests and enter the test queue. |
| `agentTests.notTestCommands` | array of strings | `[]` | Names checks that do not run tests, so a test-named package script that runs only those checks can run. |
| `agentTests.evalConfigs` | array of strings | `[]` | Lists globs for Vitest config paths that run evaluations and enter the eval queue. |
| `agentWorktree` | object | `{}` | Groups settings for main checkout edits. |
| `agentWorktree.allowMainCheckout` | boolean | `false` | Lets agents write and commit in the main checkout when `true`. |
| `rules` | object | `{}` | Groups switches for catalogued Rules. |
| `rules.on` | array of strings | `[]` | Activates Rules the session's Profile leaves out, without changing their triggers. |
| `rules.off` | array of strings | `[]` | Deactivates Rules and their write refusals. |

## Test commands

Without an opt-in, the Dispatcher refuses a recognised test command in an agent session when it runs the whole suite.
A test runner may run when it names a file, a directory or a test name, such as `bun test tests/unit/parser.test.ts`, `bun test -t parser` or `pytest -k parser`.
It may also run with `--changed`, such as `bunx checks-test --changed`, because that runs only the tests the change reaches.
A package script given a target narrows its run the same way, such as `bun run test:unit tests/unit/parser.test.ts`, and for npm only the words after `--` count.
A runner with no target, a target of `.` or `./...`, a package script such as `bun run test`, and a mutation run are refused.
The refusal tells the agent to run only the tests its task touches.
The Dispatcher does not try to close every way around this, because it exists to stop slow whole-suite runs, not to stop an agent that works around it.
With `CI=true`, the Dispatcher does not apply the local test block.
The Dispatcher does not see commands people run outside an agent session.

The Dispatcher recognises common runners and follows scripts in `package.json`.
Build, lint, and typecheck commands can run unless they start a recognised test command.
The Dispatcher allows `bun run eval` and Vitest runs that use a listed eval config.
A command that mentions cd, pushd, popd, -C, --chdir or --dir anywhere gets no repository test settings, so a Vitest eval run that passes its own --dir to the runner queues as ordinary tests without its concurrency cap.
It does not inspect arbitrary scripts or computed shell commands.

In a glob, `*` matches characters within one path component, not across a `/`.
The glob matches the end of the path as typed, so `evals/vitest.config.ts` matches `./evals/vitest.config.ts` too.
The Dispatcher ignores invalid globs.

## Main checkout

Without an opt-in, the Dispatcher refuses file writes and git commits in the main checkout.
A main checkout is the original clone, where `git rev-parse --git-dir` equals `git rev-parse --git-common-dir`.
A linked worktree passes, and a path outside any repository passes.
With `CI=true`, the Dispatcher does not apply the main checkout block.
The refusal tells the agent to create a worktree and work there.
A repository that opts out sets `agentWorktree.allowMainCheckout` to `true`.

## Errors

The Dispatcher rejects unknown keys, incorrect value types, and a Rule listed both on and off.
A shell refusal of a recognised test command names the file and the error, and every other shell command runs.
A settings file the Dispatcher cannot read still refuses the configured test commands and script paths.
The Dispatcher logs a settings file it cannot read at a prompt, keeps the declarations it read from `package.json`, and applies no switches from it.
When `package.json` cannot be read, the Dispatcher still applies the Rule switches from `.skills.json` and reports the `package.json` problem separately.
If `package.json` contains a `skills` key, the Dispatcher's log names `.skills.json` as the place for the Rule lists.
The log also names the replacement keys when the Dispatcher reads a legacy test setting on a shell call.

## Example

This repository adds a runner and a script to the commands the Dispatcher refuses, and switches off one Rule:

```json
{
  "$schema": "https://raw.githubusercontent.com/avi2d/skills/main/schema/skills.schema.json",
  "agentTests": {
    "testCommands": ["example-test"],
    "testScripts": ["scripts/*.test.sh"]
  },
  "rules": { "off": ["fix-what-you-see"] }
}
```

## Related topics

- [How a Rule reaches a harness](how-a-rule-reaches-a-harness.md)
- [Troubleshoot skills](troubleshooting.md)
