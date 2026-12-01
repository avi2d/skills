---
name: read-at-a-glance
description: "Every page, screen, report, PR description and answer a person reads says each fact once, in the fewest words that explain it, and keeps technical detail hidden until asked. An interface gives important text full contrast, accent colour a role and type a small scale. In force from the prompt for any text or interface a person reads."
kind: rule
source: local
consults:
  - interface-copy
  - typography
trigger:
  predicate: always
---

# Read at a glance

For any page, screen, report, PR description or answer a person reads:

- Say each fact once: no heading, summary or label repeated.
- Write the shortest text that still explains.
- Keep commands, versions, SHAs, paths, IDs and timestamps behind a disclosure or out, until asked.
- Give important text full contrast. Grey is for secondary text only.
- Mark action and state with an accent colour, never decoration.
- Use a few type sizes, one role each.

Depth is in the `interface-copy` and `typography` references.
