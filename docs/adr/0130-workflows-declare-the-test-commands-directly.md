---
governs: [.github/workflows/ci.yml, scripts/ci-test.sh, tests/e2e/toolchain.test.ts]
---
# 130. Workflows declare the test commands directly

Date: 2026-12-13

## Status

Accepted.
Amends the workflow template and test steps in 0122.

## Context

Dependabot changed the setup-node pin in two workflows.
The template check rejected both changes because Checks still pinned the previous commit.
When the workflows differ from the template, the wiring check reads the commands in each job.
It cannot see the tests inside a shell script.

## Decision

### Decided by the person

- Remove the dependency on Checks.

### Decided by the agent

- Run actionlint instead of comparing workflows with the template, so the repository can update action pins independently.
- Run the two test commands between separate setup and cleanup steps, so the wiring check can see them.

## Consequences

The setup script writes the test directories to the GitHub Actions environment file and adds the pinned sqlite3 directory to the path for e2e tests.
The next steps inherit those settings.
The wiring check still rejects a missing test tier while the repository uses Checks.
