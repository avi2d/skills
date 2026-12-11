---
governs: [src/dispatcher/agent-launch.ts]
---
# 130. A hand-written agent launch is refused, and the skill's brief is the proof

Date: 2026-12-11

## Status

Accepted.

## Context

A bounded survey task burned through the weekly Claude quota at 4% left, because the agent picked a model by hand instead of through the dispatch-agents skill.
The skill's step 2 runs model-pick against live quota and step 4 starts the agent with the picked model, so a launch outside the skill spends quota no pick approved.
Three harnesses run shell calls through the dispatcher: pi through its bash tool event, Claude Code and Codex through their PreToolUse hooks.

## Decision

Every agent launch the dispatcher sees is refused unless it carries the skill's brief at /tmp/dispatch-agents/.
The check lives in one module every dispatcher calls: the pi bash path, and the Claude Code and Codex hook chains before their core handlers.
The proof is the brief's path in the launch words or in herdr-app's --argv JSON, because the skill writes every brief there.
A bare pi run, a query such as --list-models, a launch of another program, and a redirect or && join are no agent launch, so they run as they are.
A background pi call is refused with it, because nohup with & starts an agent the same way.

## Consequences

The skill's own step 4 launches pass unchanged, so the hook never blocks the path it names.
A hand-written hc run, hc exec, herdr-app tab or space, or background pi stops with a refusal that names the dispatch-agents skill and model-pick.
The quota floors in dispatch-map.json still decide which model a pick may choose; this refusal only forces the launch through the pick.

## Alternatives

A marker the skill passes and the hook checks fails, because the agent writing the launch can write the marker too.
Queueing the launch for later fails, because a queued launch still spends quota no pick approved when it runs.
An allowlist of models in the hook fails, because quota moves and the map is the one source for which model may run.
