---
governs: [src/linear/checkouts.ts]
---
# 129. A Linear project names its repository in its links, and linear finds the local checkouts

Date: 2026-12-11

## Status

Accepted.

## Context

The owner wants every one of their projects worked through Linear, so the `dispatch-agents` Skill has to learn from an issue which repository its work happens in.
Linear records nothing about repositories on an issue or a project.
The owner's projects live in about forty folders under `~/Projects`, on GitHub under their own account, on GitHub under other organisations, and on a self-hosted GitLab.
The owner chose to keep the link in Linear, over a list in their shell configuration or a field in each repository: one source, seen where they plan the work, and no commit into repositories other people own.

## Decision

A project names its repository as a link in its Resources, the URL of the repository's page or its clone address.
`linear` prints the project's links on each issue, and each link's `checkouts`: the folders directly under `~/Projects` whose `origin` is the same repository.
Two addresses are the same repository when their host and path agree after the forms of git-clone(1) are read, `.git` is dropped and case is ignored.
No rule decides which links are repositories: a link to a design file or a document matches no origin and carries no checkouts.
The folders are read only when some issue's project has a link.

## Consequences

A project gets its repository in Linear's interface, on any machine, with no change to this repository.
A repository cloned outside `~/Projects`, or not cloned on this machine, shows no checkouts, and the Skill asks the person rather than guessing.
An issue's `Repository:` line in its description wins over the project's links, so a project with several repositories says per issue which one, and the Skill asks when neither settles it.
Two folders with the same origin, such as a second clone, both appear, and the Skill takes the one named like the repository.
