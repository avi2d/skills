---
name: read-at-a-glance
description: "Pages, screens, controls, UI copy and boards say each fact once, in the fewest words that explain it, and keep technical detail hidden until asked. Important text gets full contrast, accent colour a role and type a small scale. In force from the prompt for interfaces."
kind: rule
source: local
consults:
  - interface-copy
  - typography
trigger:
  predicate: always
---

# Read at a glance

For pages, screens, controls, UI copy and boards:

- Say each fact once: no heading, summary or label repeated.
- Write the shortest text that still explains.
- Keep commands, versions, SHAs, paths, IDs and timestamps behind a disclosure or out, until asked.
- Give important text full contrast. Grey is for secondary text only.
- Mark action and state with an accent colour, never decoration.
- Use a few type sizes, one role each.

Depth is in the `interface-copy` and `typography` references.
