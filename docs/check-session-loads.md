---
kind: how-to
---
# Check what a Skills session loaded

Use a load receipt to check which Dispatcher build and dispatch index a particular launch read.
An installation check tells you what is on disk, not what a running session loaded.

## Before you begin

- Skills built and an account configured as [Collect Skills installation reports](collect-installation-reports.md) describes.
- Dispatchers generated and linked as [Install and uninstall skills](install.md) describes.
- For Claude Code and Codex, `bun` on the hook shell's `PATH`.
- For Codex, the Dispatcher hooks enabled and trusted in the harness.

## Start a tracked session

1. Put `skills session run --profile ID --` before the usual harness command.
   Use an opaque label for `ID`, with lowercase letters, digits, and hyphens.
   Use the same account config and state directory as `skills report`.

   ```sh
   skills session run --profile pi-main -- pi
   skills session run --profile claude-main -- claude
   skills session run --profile codex-main -- /path/to/native/codex
   ```

2. On the account, run `skills report` and then `skills export --json`.
   The export contains the launch ID, profile label, liveness evidence, and receipts.
3. On the collector, run `skills refresh` and then `skills status --json`.
   Find the launch under the account's `sessions`.
   Compare `loaded.initial` with `loaded.latest`.

Skills registers a fresh launch before it starts the command.
Use a command that runs the harness in the same process.
The npm Codex launcher starts Codex in a separate process, so Skills refuses it before registering a launch.
The refusal names the native executable from the `@openai/codex` platform package when Skills finds it.
Pass that executable instead.
Skills recognises the launcher as the package's `bin/codex.js`, a link to it, or a package-manager shim that names it in a target marker.
Pass the native executable for any other wrapper that starts a separate process.
Skills passes through the command's terminal and exit status without changing your harness settings.
A launch that does not use the wrapper does not register.

## Read the evidence

- A Pi launch keeps its initial receipt and records a reload separately.
  Updating files on disk does not change the receipt from a running Pi session.
- Claude Code and Codex name the hook that read the index.
  When a later hook reads a different index, the initial receipt stays the same.
  The latest receipt does not predict what the next hook will read.
- If a hook is disabled, untrusted, or cannot read the index, it cannot prove a load.
  Skills accepts Pi receipts from the launched process and Claude Code and Codex receipts from its direct hooks.
  Receipts from nested harnesses do not count.
  If the launched process starts a new session, the latest receipt changes and the initial receipt stays.
- Status compares only the latest receipt with the target.
  If the latest receipt is missing or invalid, the load stays unknown even when an initial receipt exists.

Each receipt contains an opaque session ID, the executing Dispatcher's embedded build ID, and a digest of the exact bytes its index reader validated.
The collector compares the pair with its trusted manifest, not with the reporter's installed files.
A match does not identify a commit if several commits generate the same pair.
It does not prove that the model used an instruction or that every module in a mutable bundle came from the same build.

Status marks a launch active if a fresh report observed a live lease.
If the launcher stops renewing its lease without recording exit, a new report marks liveness unknown.
Status keeps a confirmed exit even when the report expires.
Reports include up to 64 launches for the scope.
Unconfirmed launches come first, followed by terminal evidence the collector has not acknowledged, then acknowledged terminal launches.
Skills prunes excess confirmed-exited launches only after the collector has committed their terminal evidence.
Unknown liveness never permits pruning.
An unavailable reference route delays pruning, not reporting.

## Retire a launch deliberately

1. On the account, run `skills session retire LAUNCH_ID` with the launch ID from its report.
   Use the same account config and state directory as `skills report`.
2. Run `skills report` on the account, then `skills refresh` on the collector.
3. Check that status includes `retiredAt` and that any open launch episodes recovered as `scope_retired`.

Retirement records your decision to stop monitoring that launch.
It does not stop the command, prove exit, or prove a matching load.
Repeating the command keeps the original retirement time.
Retirement evidence stays on the account even when liveness is unknown.

## Upgrade the collector before accounts

1. Upgrade the collector first.
   Its readers accept strict `skills.report.v1` and `skills.report.v2` reports, including reports already in SQLite.
   They also accept both manifest versions without changing a v1 manifest's identity.
2. Upgrade the accounts and regenerate their Dispatchers.
   Accounts emit `skills.report.v2`, and manifest builds emit `skills.manifest.v2`.
3. Run `skills report` on each account and `skills refresh` on the collector.
   Check that each account's collection result is `accepted`.

Trusted references accept v1 and v2 documents and preserve nested manifest versions.
The collector sends a v1 reference if the manifest is v1 or absent and there are no acknowledgements to send.
A v2 reference carries the v2 manifest, terminal acknowledgements, or both.
Old accounts cannot read a v2 reference.
Keep an old account pinned to a v1 manifest until you upgrade it.
A retry keeps the last committed terminal acknowledgements without treating the old report as a new observation.

## Related topics

- [Collect Skills installation reports](collect-installation-reports.md)
- [Watch Skills installation alerts](watch-installation-alerts.md)
- [Verify a Skills installation](verify-installation.md)
