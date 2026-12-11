---
governs: [src/linear/linear.ts]
---
# 128. The dispatch-agents Skill reads Linear issues with a command that takes the key from LINEAR_API_KEY

Date: 2026-12-11

## Status

Accepted.

## Context

The owner asked for the `dispatch-agents` Skill to start agents from Linear issues.
An agent given only an identifier such as `ENG-123` has nothing to work from, so the issue's text has to reach its brief.
Linear's API key is a secret: the owner keeps it in Bitwarden, and their shell configuration exports it in interactive zsh as `LINEAR_API_KEY`.
A Skill step that called the API with `curl` would put the key on a command line the agent writes, and would leave the agent to read GraphQL errors by eye.

## Decision

`bun run linear issues <identifier or URL>...` reads every named issue in one GraphQL request and prints each one's title, description, URL, state, team, project, labels and branch as JSON.
It takes an identifier in any case or a `linear.app` issue URL, and refuses anything else before sending a request.
`bun run linear project <name>` reads a project's open issues in the same shape, Urgent first and no priority last, and fails rather than print a list cut at one page.
Each identifier and project name travels as a GraphQL variable, never inside the query text.
It reads the key from `LINEAR_API_KEY` and nowhere else.
Any issue Linear does not return fails the whole command, naming the identifier.
A worktree for an issue's task is on the branch Linear names for it.

## Consequences

The key never appears in a command an agent writes or in the Skill's text.
A machine without `LINEAR_API_KEY` in its environment cannot read issues, and the command says so.
Finding the nearest key for a project, such as one per Linear workspace, is not done: one key reads every issue its owner can see.
