---
name: qase-results
description: "Sends a session in a repository that reports to Qase to the qase-format reference. Fires on a file named for Qase, or on the step report writer of a Qase-reporting end-to-end suite."
kind: rule
source: local
consults:
  - qase-format
trigger:
  - predicate: repo-contains
    glob: "**/*qase*"
  - predicate: repo-contains
    glob: "src/step-report.ts"
---

Pull the `qase-format` reference.
