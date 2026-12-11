---
governs: [library/utility/skills/dispatch-agents/SKILL.md]
---
# 127. The dispatch-agents Skill starts agents on another machine through hc

Date: 2026-12-11

## Status

Accepted.
Amends 0125: a task can run on a machine other than the one the Skill runs on.

## Context

The owner works on several machines, and asked whether a session on one can start agents on another, bound to it or not.
`hc` already reaches the machines that `hc machine ls` lists: `hc run --on` starts a terminal there, `hc exec --on` runs a command, and `hc file write --on` writes a file.
The terminal app keeps a space and its tabs on one machine, and `space.new --machine` makes a space on another.
Trials on the owner's second machine showed what holds across machines:
a child there keeps the session's terminal as its parent, `hc wait --children all` counts it, and its exit reaches the parent.
A child that sends to its parent by the bare id fails there, while the address in its own `parent` field, which carries the machine's name, reaches the parent.
`hc run --cwd` does not expand `~` on the other machine, so the start fails.

## Decision

The person names the machine in the message, from the list `hc machine ls` prints; a task with none runs here.
The Skill makes the worktree and writes the brief on that machine through `hc exec --on` and `hc file write --on`, with paths written from that machine's home.
It finds that machine's checkout at the repository's path under the home, and asks the person when its origin differs.
A bound agent starts with `hc run --on`.
An unbound agent starts in a tab of a space on that machine whose folder is the checkout, or in a new space there when none matches.
Every bound agent, here or there, reports to the address in its own `parent` field.
`model-pick` still runs here, and `pi --list-models` runs on the agent's machine.

## Consequences

An unbound agent on another machine shows in the terminal app under that machine's space, not in the space the session runs in.
The quota `model-pick` reads is this machine's, so a pick holds on the other machine only when its pi is logged in to the same accounts.
The checkout has to sit at the same path under each home; a repository elsewhere stops for the person.

## Alternatives

Starting an unbound agent with `hc run --on --no-parent` gives it no tab, so the person finds it only through `hc ls`.
Running `model-pick` on the other machine needs the skills checkout, subquo and the TypeSafe key there as well, for a quota that is the same accounts.
Writing the session's address into the brief needs this machine's name as the other machine knows it, which no command here prints.
