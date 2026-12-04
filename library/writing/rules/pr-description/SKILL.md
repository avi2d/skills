---
name: pr-description
description: "Sends a session that creates or edits a pull request to the pr-format reference. Fires on gh or gh-axi pr create and pr edit."
kind: rule
source: local
consults:
  - pr-format
trigger:
  predicate: tool-call
  tool: bash
  argument: command
  matches: "**gh{,-axi} pr {create,edit}**"
---

Pull the `pr-format` reference.
If the PR already exists, edit its body with `gh pr edit` so it has the blocks before reporting it.
