---
governs: [src/dispatcher/pi-dispatcher.ts, src/dispatcher/pi-placement.ts]
---
# 120. A Rule that comes into force later stays where it went in

Date: 2026-12-10

## Status

Accepted.
Amends 0002: only the Rules in force at a session's first request ride at the front.

## Context

0002 put every Rule in force into one message at the front of each request, so that the bytes before the conversation stay the same and a provider's cache keeps its prefix.
That holds only while the set of Rules in force does not change.
When a Rule comes into force mid-session, the first message changes, and every byte after it changes with it.

On `claude-bridge` that costs more than a cache miss.
The bridge keeps one Claude Code session per pi session and sends only the messages pi appended.
A request whose earlier messages differ is not an append, so the bridge imports the whole history into a new Claude Code session, and the cache is read only up to the system prompt.

Two sessions on `claude-bridge/claude-opus-5-5` on 2026-12-10 had 4 and 6 such resets, each matching a Rule coming into force and a new Claude Code session file.
About 77% of what those sessions wrote to the cache was written after one of those resets.

## Decision

The Rules in force at a session's first request go in one message at the front, as before.
A Rule that comes into force later goes in at the end of the history as it stands at the first request that carries it, and on every request after that it stays between the same two messages.
A history that shrinks below that place moves the Rule to the new end.
A withdrawn Rule loses its place, and a compaction or a new session places every Rule in force at the front again.

The messages an earlier request sent are then the same bytes in the next request, so the prefix a provider cached still matches.

## Measurements

A probe of four turns on `claude-bridge/claude-haiku-5-5`, each a fresh `pi -p -c` with only the bridge and the Dispatcher loaded, in which Rules came into force at the second and third turns:

| | Front, every request | Placed where it went in |
| --- | --- | --- |
| Resets to a near-empty cache read | 2 | 0 |
| Claude Code session files | 6 | 4 |
| Tokens written to the cache | 28,016 | 12,732 |

A Rule placed mid-history is followed as well as one at the front, on the cases `bun run eval` holds for `comment-discipline` and `typescript-best-practices`, on `claude-bridge/claude-opus-5-5` at high, 3 repeats per case.
In both arms the Rule came into force after the agent's first tool call, so the arms differ only in where it went:

| Arm | Passed with the Rule | Passed without it |
| --- | --- | --- |
| At the front | 21/21 | 3/21 |
| Where it went in | 20/21 | 3/21 |

The one failure is `json-config`, where the agent cited the Rule and still wrote three `as` assertions.
Fisher's exact test gives p = 1.0 between the two arms, and 3 repeats rule out a large drop, not a small one.

## Consequences

- A session whose Rules come into force as it goes keeps its cache across those moments, on `claude-bridge` and on any provider that caches by prefix.
- Places live in the Dispatcher's memory, as `inForce` does. A session resumed in a new process places every Rule it brings into force at the front of the first request, so the first request after a resume still misses the cache past the first changed message.
- A Rule that comes into force late reads to the model as a message in the middle of the conversation. On `claude-bridge` it arrives as a message queued during the turn.
