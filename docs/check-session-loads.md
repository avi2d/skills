---
kind: how-to
---
# Check what a Skills session loaded

Use a load receipt to check which Dispatcher build and dispatch index a particular launch read.
An installation check tells you what is on disk, not what a running session loaded.

## Before you begin

- Skills built and an account configured as [Collect Skills installation reports](collect-installation-reports.md) describes.
- Dispatchers generated and linked as [Install and uninstall skills](install.md) describes.
- For Codex, the Dispatcher hooks enabled and trusted in the harness.

## Start a tracked session

1. Put `skills session run --profile ID --` before the usual harness command.
   Use an opaque label for `ID`, with lowercase letters, digits, and hyphens.
   Use the same account config and state directory as `skills report`.

   ```sh
   skills session run --profile pi-main -- pi
   skills session run --profile claude-main -- claude
   skills session run --profile codex-main -- codex
   ```

2. On the account, run `skills report` and then `skills export --json`.
   The export contains the launch ID, profile label, liveness evidence, and receipts.
3. On the collector, run `skills refresh` and then `skills status --json`.
   Find the launch under the account's `sessions`.
   Compare `loaded.initial` with `loaded.latest`.

Skills registers a fresh launch before it starts the command.
It passes through the command's terminal and exit status without changing your harness settings.
A launch that does not use the wrapper does not register.
`launchCoverage: "registered_only"` does not mean that every session or worker uses it.

## Read the evidence

- A Pi launch keeps its initial receipt and records a reload separately.
  Updating files on disk does not change the receipt from a running Pi session.
- Claude Code and Codex name the hook that read the index.
  When a later hook reads a different index, the initial receipt stays the same.
  The latest receipt does not predict what the next hook will read.
- If the hook is disabled, untrusted, or cannot read the index, it cannot prove a load.
  If one launch hands the Dispatcher more than one native session ID, the load comparison is unknown.

Each receipt contains an opaque session ID, the executing Dispatcher's embedded build ID, and a digest of the exact bytes its index reader validated.
The collector compares the pair with its trusted manifest, not with the reporter's installed files.
A match does not identify a commit if several commits generate the same pair.
It does not prove that the model used an instruction or that every module in a mutable bundle came from the same build.

Status marks a launch active if a fresh report observed a live lease.
If the launcher stops renewing its lease without recording exit, a new report marks liveness unknown.
Status keeps a confirmed exit even when the report expires.
Reports include up to 64 recent launches for the scope and list unconfirmed exits before confirmed exits.

## Related topics

- [Collect Skills installation reports](collect-installation-reports.md)
- [Watch Skills installation alerts](watch-installation-alerts.md)
- [Verify a Skills installation](verify-installation.md)
