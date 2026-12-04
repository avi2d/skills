---
name: qase-results
description: "Qase test cases and automated step results, including concise observed text and attachments."
kind: rule
source: local
trigger:
  predicate: always
---

# Qase results

Keep test cases only in Qase, with numbered action and expected-result steps.
Keep source code links, file links, and private information out of case descriptions.
Keep machine names, hosts, people, tokens, and other private information out of Qase.

Publish automated results in the Maracuya format, with a screenshot for every step.
In each step table, put only the short text checked on the matched element in Observed.
Attach a full screen read instead of putting it in the table.
