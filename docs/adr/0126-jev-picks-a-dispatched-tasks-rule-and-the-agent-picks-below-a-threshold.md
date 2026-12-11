---
governs: [src/model-pick/rule-choice.ts]
---
# 126. Jev picks a dispatched task's rule, and the agent picks below a threshold

Date: 2026-12-11

## Status

Accepted.
Amends 0125: the rule for a task comes from the classifier Jev before the agent reads the rules.

## Context

Each rule in `dispatch-map.json` has a `when` in prose, and the agent running the `dispatch-agents` Skill matched each task to one.
That match was the one step of the pick no program made, and nothing checked it.
The owner asked for TypeSafe's classifier Jev to make the match, and for the agent to make it only when Jev is unsure.
Jev answers a choice question with a probability per label and a confidence.
An earlier dispatcher the owner ran called the same model for the same job, with a floor of 0.6 under which the answer counted as ambiguous.

## Decision

`bun run model-pick pick --task <text>` sends Jev the task text and every rule's `id` and `when`, with `default` for a task no rule fits.
At or above `classifier.threshold` in the map, the command walks the rule Jev chose and reports `"ruleBy": "jev"` with the confidence.
Below it, when Jev names no rule, or when Jev cannot be reached, the command reads no quota and exits 3 with the reason and Jev's three likeliest rules.
The agent then chooses the rule from the `when` texts and runs `pick --rule <id>`.
pi-ai makes the call, and reads the key from `TYPESAFE_API_KEY`.
The threshold starts at that dispatcher's 0.6.

## Consequences

Each task's text and the rules leave the machine for TypeSafe.
Without `TYPESAFE_API_KEY`, every task goes to the agent, as before this record, and the output says why.
Jev picks the best fit, not the first fit in the map's order, so a task two rules fit may land on the later one.
The threshold rests on that dispatcher's number and a handful of tasks, until a set of tasks labelled by the owner measures it.

## Alternatives

Keeping the match with the agent, which then explains its choice in the report, makes a wrong match visible but leaves it to judgment every time.
Matching keywords in code needs a field per rule that the prose `when` does not hold, and sends any task worded another way to the default list.
Calling Jev from the Skill through pi's codemode works only in pi, and the Skill also runs in Claude Code and Codex.
