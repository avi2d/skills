---
governs: [harness/local-tests/local-tests.ts, harness/local-tests/script-files.ts, harness/local-tests/task-runners.ts]
---
# 124. The local test block reads the scripts and Makefiles a command runs

Date: 2026-12-11

## Status

Accepted.
Amends 0116: a recognised test command now includes one a shell script or a Makefile target runs, and the task runners listed below.

## Context

The owner wants agents never to run tests locally, in any project, with CI as the only test run.
On 2026-12-11 the block refused `bun test` but let `sh ./run.sh`, `./run.sh`, `bash run.sh` and `make test` run a script whose body was `bun test`.
`rspec`, `mvn test`, `dotnet test` and `just test` also passed, because the Dispatcher knew none of them.

## Decision

When a command runs a shell script, the Dispatcher reads the script and checks its body as it checks the command.
A shell script is a file a shell is named to run, such as `sh run.sh`, a file `source` or `.` reads, or a path run directly whose first line names a shell or names no interpreter.
A script that runs another script is followed, and a script reached twice is read once.
A script with a different interpreter, a file over 1 MB and a binary file are not read.

`make` and `gmake` are refused for a target named like a test, such as `test`, `unit-test` or `test:e2e`, and for `check`, the target the GNU Coding Standards name for running a package's tests.
For any other target, the Dispatcher reads the Makefile and checks the recipes of that target and its prerequisites, and follows `$(MAKE)` into the next Makefile.

These task runners are refused for a test target: `just`, `task`, `rake`, `mise`, `dotnet`, `swift`, `mix`, `lein`, `flutter`, `dart`, `zig` and `sbt`.
`mvn` is refused for the lifecycle phases that run the test phase, from `test` to `deploy`, unless `-DskipTests` or `-Dmaven.test.skip=true` is given.
`gradle` is refused for a test task and for `check` and `build`, which depend on `test`, unless `-x test` is given.
`rspec`, `phpunit`, `ctest`, `tox`, `nox` and `cargo nextest` join the recognised runners.

## Consequences

A script that has a test command in a branch it never takes is refused, so the block errs toward refusing.
A justfile, a Taskfile or a Rakefile is not read, so their task names decide.
A script in another language that starts tests, and a runner on none of these lists, still run until a repository names them in `agentTests.testScripts` or `agentTests.testCommands`.

## Alternatives

Refusing every script a command runs would stop build and release scripts that never start tests.
Running a script under a tracer to see what it starts would run the tests the block exists to stop.
