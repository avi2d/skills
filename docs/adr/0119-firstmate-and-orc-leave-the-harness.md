---
governs: [src/generate/link.ts, harness/pi/extensions/herdr-model-label.ts, harness/pi/extensions/transcript-style/index.ts, tests/unit/budget.test.ts]
---
# 119. Firstmate and orc leave the harness

Date: 2026-12-10

## Status

Accepted.
Supersedes 0036 and 0081: no session-naming extension is linked into pi.
Supersedes the Firstmate part of 0112: no link is made for Firstmate, and only the retirement of `secondmate-harness` stays.

## Context

The owner's main harness is pi under herdr, and the owner no longer drives it through Firstmate or orc.
The extensions still read Firstmate's pane variables, `FM_TASK_ID` and `FM_TASK_INBOX`, which nothing sets once Firstmate is gone.
`~/.orc/orchestrator.md` was linked from `harness/orc/orchestrator.md` for `orc chat`, and a budget test held that file to 4,000 characters.

## Decision

`harness/orc/` is deleted, with its link test and its budget test, and `.orc/orchestrator.md` joins `RETIRED`, so a link removes it from $HOME.
`herdr-model-label.ts` leads no model token with a worker prefix, and reads no environment beyond herdr's own.
`transcript-style` styles replies in every session rather than only in a session without `FM_TASK_INBOX`.
The Firstmate and orc binaries and their state in $HOME stay where they are, and removing them is left to the owner.

## Alternatives

Keeping the checks costs nothing at run time, because the variables are never set, but it keeps code and tests for a tool no session runs.
