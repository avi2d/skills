---
governs: [harness/main-checkout/main-checkout.ts, src/dispatcher/pi-bash.ts, src/dispatcher/pi-dispatcher.ts, src/dispatcher/hook-harness.ts, src/dispatcher/claude-dispatcher.ts, src/dispatcher/codex-dispatcher.ts, schema/skills.schema.json, harness/local-tests/project-settings.ts, docs/repository-settings.md]
---
# 123. Agents edit in a git worktree, and the main checkout refuses writes and commits

Date: 2026-12-11

## Status

Accepted.

## Context

Several agents share one checkout on this machine, and their uncommitted files mix.
One agent had to step around files another agent left uncommitted.
The owner decided that a program refuses the edit, in the style of the local test refusal, and not a Rule of advice.
This machine also holds linked worktrees under `~/.treehouse`, and those stay usable.

## What was considered and rejected

- A Rule of advice that asks agents to use a worktree.
A request spends context on every session and an agent under pressure skips it.
- Refusing with a path prefix, such as refusing every path under the repository root.
A prefix cannot tell the original clone from a linked worktree inside it.
- Special handling for paths under `~/.treehouse`.
Git already tells a linked worktree from the original clone, so no path list needs keeping.

## Decision

The Dispatcher refuses a file write and a file edit whose target sits in the main checkout.
The Dispatcher refuses a `git commit` run in the main checkout.
A main checkout is the directory where `git rev-parse --git-dir` equals `git rev-parse --git-common-dir`.
A linked worktree passes the check, and a path outside any repository passes the check.
`agentWorktree.allowMainCheckout` in `.skills.json` lifts the refusal when `true`, and the default is `false`.
With `CI=true` the refusal does not apply.
The refusal message names the worktree command the agent runs next.
Each refusal leaves a `main-checkout` line in the dispatch log.

## Consequences

Agents that shared one checkout now land in separate worktrees, so uncommitted files no longer mix.
After `bun run link`, an agent already working in a main checkout meets the refusal until it moves to a worktree.
Each refused call costs two `git rev-parse` runs plus one `git rev-parse --show-toplevel` run for the settings lookup.
