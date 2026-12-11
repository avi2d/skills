---
governs: [src/model-pick/model-pick.ts, src/model-pick/pick.ts, src/model-pick/schemas.ts, library/utility/skills/dispatch-agents/dispatch-map.json]
---
# 125. The dispatch-agents Skill picks its model from a map in this repository

Date: 2026-12-11

## Status

Accepted.
Amended by 0126: the classifier Jev picks a task's rule, and the agent picks only below a threshold.
Amended by 0127: a task can run on another machine that hc reaches.

## Context

The `dispatch-agents` Skill starts one pi agent per task in a terminal of its own, and picks each agent's model from a list of candidates walked against the quota `subquo read --json` reports.
The list and the walk lived in the repository `avi2d/agent-dispatch`, which keeps one map per project and also starts workers on another machine through Paseo.
The Skill cloned that repository on every run, and VISION has this repository hold no path into another one.
Record 0112 kept a machine's fleet settings out of this public repository, and the owner asked for this map to live in it anyway, one map for every project for now, and for the Paseo half to stay out.

## Decision

`library/utility/skills/dispatch-agents/dispatch-map.json` holds the rules, the default list, the account each provider bills and the quota floor.
`bun run model-pick rules` lists the rules, and `bun run model-pick pick --rule <id>` walks the rule's list against the quota and prints the first candidate with room, or exits 2 when none has room.
The walk is the one `avi2d/agent-dispatch` runs: a candidate needs a fresh, unexpired reading, its quota is the lowest window that applies to its scope, and it needs more than the larger of the map's floor and its own.
Nothing here starts a worker through Paseo or picks a reviewer.

## Consequences

A change to a rule is a pull request here, and `avi2d/agent-dispatch` keeps its own copy for its Paseo workers, so the two drift unless someone copies a change across.
Every project gets the same rules until the map grows a per-project entry.
The map names the owner's providers and the account `main`, so a public user replaces it before the Skill picks well for them.

## Alternatives

Cloning `avi2d/agent-dispatch` on each run kept one copy of the rules, but needs `gh` access to a private repository and holds a path into another repository.
Letting the agent walk the list from the Skill's prose leaves a decidable choice for a model to get right, and the floors and expired readings are easy to get wrong.
A `--config` flag in agent-dispatch keeps one walk, and still makes this Skill clone another repository on every run.
