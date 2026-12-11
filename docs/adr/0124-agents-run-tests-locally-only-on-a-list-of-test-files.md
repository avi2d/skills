---
governs: [harness/local-tests/local-tests.ts]
---
# 124. Agents run tests locally only on a list of test files

Date: 2026-12-11

## Status

Accepted.
Amends 0116: without `agentTests.allowLocal`, the Dispatcher lets a test runner run on a list of test files and refuses every other recognised test command.

## Context

The block refused every recognised test command, so an agent could not check the one test file its change touched, and the refusal said CI was the only test run.
The owner's problem is different: agents ran whole suites locally, through `package.json` scripts and the like, and that slowed development.
The owner also said the block does not need to close every way around it, because an agent that wants to get past it will.

## Decision

A recognised test runner may run when every operand it gets is a path to an existing file, such as `bun test tests/unit/a.test.ts`.
Values of name filters such as `-t`, `-k` and `--grep` are not operands, so a filter narrows a list of files but does not replace it.
A directory, a glob the shell has not expanded, a filter alone, a package script and a Stryker mutation run are still refused.
The refusal tells the agent to run only the test files its change touches, listed by path, and says CI is the test run for the whole suite.

## Consequences

An agent can check its change locally, and a whole-suite run goes to CI.
A repository script that runs the suite on files it is given is refused, because the Dispatcher only reads a runner's own arguments.
A determined agent can still get a whole suite past the block, for example through a script the Dispatcher does not read, and the block accepts that.

## Alternatives

Allowing a name filter without files would keep a slow run, because the runner still loads every test file to filter them.
Closing more ways around the block, such as reading shell scripts and Makefiles, adds code for a goal the owner does not have.
