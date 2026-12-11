---
governs: [src/dispatcher/dispatch.ts, src/dispatcher/hook-harness.ts, src/dispatcher/pi-dispatcher.ts, src/dispatcher/run-state.ts]
---
# 122. The verdict gate leaves the Dispatcher

Date: 2026-12-11

## Status

Accepted.
Supersedes 0048, 0076 and 0077: no Dispatcher runs a repository's checks where a session settles.
Amends 0118: `.no-mistakes.yaml` is deleted, so the kit's `checks-no-mistakes-test` gate has no file to judge.

## Context

The gate ran the checks a repository's `.no-mistakes.yaml` declared for its push gate, and only in a checkout with a `no-mistakes` remote.
0121 took no-mistakes out of the harness, and the owner removed it from their machines, so no checkout the owner works in has that remote and the gate never runs.
Its code stayed in all three Dispatchers: the Stop hook of Claude Code and Codex, pi's `agent_before_settle`, a `gate` field in the run state, and four actions in the dispatch log.

## Decision

`src/dispatcher/gate.ts`, `src/dispatcher/gate-config.ts` and `src/dispatcher/verdict.ts` are deleted with their tests.
The `settled` and `verdict` events and the `verify`, `passed`, `hold` and `release` actions leave the core.
Claude Code's and Codex's Stop hook gets no reply, and the pi Dispatcher no longer listens for `agent_before_settle` or `message_end`.
The run state no longer has a `gate` field, and decoding drops one a session stored before this, so that session keeps its Rules.
`.no-mistakes.yaml` is deleted, and CI stays where the tests run.

## Alternatives

Keeping the gate behind a check for the remote costs three modules, a hook reply mode and a field of the run state that no session on this machine reaches.
Reading the checks from another file instead of `.no-mistakes.yaml` is a new feature, and nothing asks for it.
