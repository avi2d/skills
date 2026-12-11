---
governs: [src/dispatcher/agent-launch.ts, src/model-pick/model-pick.ts, src/dispatcher/pick-record.ts]
---
# 130. A hand-written agent launch is refused, and the recorded pick is the proof

Date: 2026-12-11

## Status

Accepted.

## Context

A bounded survey task burned through the weekly Claude quota at 4% left, because the agent picked a model by hand instead of through the dispatch-agents skill.
The skill's step 2 runs model-pick against live quota and step 4 starts the agent with the picked model, so a launch outside the skill spends quota no pick approved.
Three harnesses run shell calls through the dispatcher: pi through its bash tool event, Claude Code and Codex through their PreToolUse hooks.

## Decision

Every agent launch the dispatcher sees is refused unless it names a Linear issue and matches the pick the skill recorded for it.
The check lives in one module every dispatcher calls: the pi bash path, and the Claude Code and Codex hook chains before their core handlers.
The proof is a record beside the issue's brief at /tmp/dispatch-agents/<ID>.md holding the picked model, effort and time, because the skill writes the issue there and model-pick writes the record when the skill passes --for-brief.
The refusal names the skill and the pick, and never the record's path, because a path in the message teaches the bypass it guards.
A bare pi run, a query such as --list-models, a launch of another program, and a redirect or && join are no agent launch, so they run as they are.
A background pi call is refused with it, because nohup with & starts an agent the same way.
A record older than a day authorizes nothing, because quota moved since.

## Consequences

The skill's own step 4 launches pass, because each names its issue and step 2 records the pick the launch carries.
A hand-written launch stops even when it names a brief, unless the brief names an issue and its model and effort match the fresh record for that issue.
The quota floors in dispatch-map.json still decide which model a pick may choose; this refusal only forces the launch through the pick.

## Alternatives

A marker the skill passes and the hook checks fails, because the agent writing the launch can write the marker too.
The brief's path as the proof fails, because the refusal names the path and the agent writing the launch can write a file there too.
Queueing the launch for later fails, because a queued launch still spends quota no pick approved when it runs.
An allowlist of models in the hook fails, because quota moves and the map is the one source for which model may run.
