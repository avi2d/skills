---
kind: how-to
---
# Collect Skills installation reports

Use Skills to check installations on several accounts without opening a panel.
Run a reporter on each account and one collector for the accounts you enroll.
Neither command updates an installation or starts a harness.

## Before you begin

- The `skills` executable, built as [Verify a Skills installation](verify-installation.md) describes.
- The Bun version pinned in each target commit's `.bun-version`, on the collector's `PATH`.
- An account that can read each enrolled report through a file or a restricted SSH route.
- Git on the collector, with access to the upstream you trust.

## Write a report on each account

1. Create `$XDG_CONFIG_HOME/skills/account.toml`, or `$HOME/.config/skills/account.toml` if `XDG_CONFIG_HOME` is unset.
   Make the file readable only by its owner.
   Replace the example paths.
   Use the same opaque scope IDs in the reporter and collector files.
   Do not use hostnames, usernames, or paths as IDs because reports include the IDs.

   ```toml
   checkout = "/home/example/src/skills"
   reference = { kind = "file", path = "/home/example/trusted-reference.json" }
   scope = { machine = "m-01", environment = "e-01", account = "a-01", install = "i-01" }
   ```

1. Enroll the account on the collector and run `skills refresh` before the first report.
   Give the reporter read access to its scoped reference as described below.
1. Run `skills report`, then `skills export --json` from the account that ran the linker.
   The export contains the last complete report and does not run a check.
   For a direct comparison, save the reference's `manifest` object as a JSON file outside the checked installation.
   Run `skills verify --json` with the same `--checkout`, the reference's `revision` as `--revision`, and that file as `--manifest`.
   Compare its output with the exported `facts`.
   The timestamps can differ because the commands check separately.

1. Schedule `skills report` every five minutes.
   Keep its state directory between runs so it can advance the sequence.

The private report is `account-report.json` under `$XDG_STATE_HOME/skills/monitor`, or `$HOME/.local/state/skills/monitor` if `XDG_STATE_HOME` is unset.
Set `SKILLS_MONITOR_STATE` to use a separate absolute state directory.
Set `SKILLS_MONITOR_CONFIG` to use a specific absolute TOML file.
Use distinct state directories if one account reports more than one installation.

## Enroll accounts on the collector

1. Create `fleet.toml` in the same config directory the reporter uses, on the collector's account.
   Make the file readable only by its owner.

   ```toml
   manifestDir = "/home/example/.config/skills/manifests"

   [[accounts]]
   scope = { machine = "m-01", environment = "e-01", account = "a-01", install = "i-01" }
   route = { kind = "file", path = "/home/example/.local/state/skills/monitor/account-report.json" }

   [[accounts]]
   scope = { machine = "m-02", environment = "e-02", account = "a-01", install = "i-01" }
   route = { kind = "ssh", host = "skills-export-example" }

   [[accounts]]
   scope = { machine = "m-03", environment = "e-01", account = "a-01", install = "i-01" }
   excluded = true
   ```

   Use a file route only if the collector already has permission to read that report.
   Do not grant access to the reporting account's whole state directory.
   If you stage exports in a shared directory, move each complete export into place instead of rewriting it in place.

   For an SSH route, set the alias in the collector's SSH config.
   Pin the server's host key and set a dedicated `IdentityFile` for this route.
   On the server, restrict that key to the full path to the executable followed by `export --json`.
   Use a forced command in `authorized_keys` with the `restrict` key option.
   Do not use a key that grants a shell.
   A refused route leaves the other accounts visible.

1. Keep `manifestDir` writable only by the collector's owner.
   The collector builds a manifest from each exact target commit in an isolated directory, using its pinned Bun version and frozen lockfile.
   Dependency lifecycle scripts do not run.
   It caches the result under `manifestDir/skills.manifest.v1/<commit>.json`.
   Do not populate this cache from an installed checkout.
   A build failure leaves installed comparison unknown without hiding a proven Git lag.

   The collector fetches `refs/heads/main` from the public Skills repo into its own Git cache.
   Set `upstream` and `ref` at the top of `fleet.toml` if you use a different trusted source.
   This upstream supplies executable build code, so use only a source you trust.
   To keep an account at a fixed revision, set `pin` in its account entry to the full commit ID.
   If every monitored account has a pin, the collector fetches only missing pinned commits, not the moving ref.

1. Give each reporter read access to its reference, not to the collector's whole state directory.
   Each refresh writes `references/<machine>/<environment>/<account>/<install>.json` inside the collector's state directory.
   A file reference must resolve outside the checked installation.
   Use an operator-controlled path that the checked installation cannot replace.
   If you stage a reference elsewhere, deliver each complete file atomically through your trusted transport.
   No account configuration edit is needed when the target moves.

   For a remote collector, set `reference = { kind = "ssh", host = "skills-reference-example" }` in `account.toml`.
   Pin its host key and use a dedicated key restricted to `skills reference --json --scope m-01/e-01/a-01/i-01` on the collector.
   Apply the same SSH restrictions as for the report route, including a forced command and no shell.
   The reference route returns only that scope's target and trusted expectations, never account settings or paths.
   A missing reference produces unknown facts, not a healthy installation.

1. Run `skills refresh`, then `skills status --json`.
   After the first successful refresh, schedule it on the collector.
   Do not schedule it on each reader.

## Read a collection without the network

Run `skills status --json` on the collector.
It reads the last committed cycle from `fleet.sqlite` in the state directory.
Before a state file exists, it reads enrollment and shows the accounts without observations.
It never fetches a ref or runs SSH.

- Read `desired.current` for the last resolved target.
  When a refresh cannot reach upstream, it sets `desired.current` to null, keeps the earlier target in `desired.lastResolved` and records the failed attempt in `desired.failedAt`.
  The reference each account reads keeps that earlier revision and manifest, so reports during an outage still compare against it.
- Read `comparison.checkout` and `comparison.installed` separately.
  `comparison.behind` is a count only when the Git cache can prove the relation.
  Installed comparison matches a content ID over all manifest expectations except the commit ID.
  Identical expectations at different commits can match without claiming the checkout is at the newer commit.
- Read `collection` for the result of the last attempt and `last.receivedAt` for the last accepted report.
  A replay, bad sample time, or failed route does not move that timestamp.
- Read `ageMs` and `freshness` for the sample's age, measured from `last.report.facts.checkedAt`.
  Skills uses the earlier of sample time and receipt time, so a fast reporter clock cannot make the sample look newer.
  Negative ages clamp to zero.
  After 15 minutes, or while `desired.current` is null, `comparison` is unknown and `lastComparison` keeps the dated result against `desired.lastResolved`.

## Related topics

- [Watch Skills installation alerts](watch-installation-alerts.md)
- [Verify a Skills installation](verify-installation.md)
- [The skills config](config.md)
