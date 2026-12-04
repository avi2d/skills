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

Pull `pr-format`. `gh pr edit` an open PR to match before reporting it.
