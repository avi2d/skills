---
governs: [harness/local-tests/local-tests.ts]
---
# 124. Agents run locally only the tests their task touches

Date: 2026-12-11

## Status

Accepted.
Amends 0116: without `agentTests.allowLocal`, the Dispatcher lets a test runner run when it names what to run, and refuses a run of the whole suite.

## Context

The block refused every recognised test command, so an agent could not check the tests its change touched.
The owner's problem is narrower: agents ran whole suites locally, through `package.json` scripts and the like, and that slowed development.
The owner wants the agent to run the set of tests its task touches, and does not want the block to close every way around it, because an agent that wants to get past it will.
Whether a repository has CI does not decide this, so the refusal does not mention CI.

## Decision

A recognised test runner may run when it gets a target: a file, a directory, or a test-name filter such as `-t`, `-k`, `-m`, `--grep` or `-run`.
Values of options such as `--timeout`, `-n` and `-c` are not targets, and neither are `.` and `./...`.
A runner with no target, a package script such as `bun run test` and a Stryker mutation run are refused.
The refusal tells the agent to run only the tests its task touches, and does not name `agentTests.allowLocal`, so it does not point the agent at a way to run everything.

## Consequences

An agent can check its change locally with the runner's own arguments.
A target that covers most of the suite, such as `bun test tests`, still runs, and the block accepts that.
A repository script that runs tests on a target it is given is refused, because the Dispatcher reads only a runner's own arguments.

## Alternatives

Allowing only a list of test files keeps an agent from naming the tests of a task by directory or test name, which is how a task's tests are usually picked.
Reading shell scripts and Makefiles to close more ways around the block adds code for a goal the owner does not have.
