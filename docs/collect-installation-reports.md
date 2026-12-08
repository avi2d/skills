---
kind: how-to
---
# Collect Skills installation reports

Use Skills to check installations on several accounts without opening a panel.
Run a reporter on each account and one collector for the accounts you enroll.
Neither command updates an installation or starts a harness.

## Before you begin

- The `skills` executable and a trusted manifest, built as [Verify a Skills installation](verify-installation.md) describes.
- An account that can read each enrolled report through a file or a restricted SSH route.
- Git on the collector, with access to the upstream you trust.

## Write a report on each account

1. Create `$XDG_CONFIG_HOME/skills/account.toml`, or `$HOME/.config/skills/account.toml` if `XDG_CONFIG_HOME` is unset.
   Make the file readable only by its owner.
   Replace the example paths and commit ID.
   Use the same opaque scope IDs in the reporter and collector files.
   Do not use hostnames, usernames, or paths as IDs because reports include the IDs.

   ```toml
   checkout = "/home/example/src/skills"
   revision = "0123456789abcdef0123456789abcdef01234567"
   manifest = "/home/example/.config/skills/approved.json"
   scope = { machine = "m-01", environment = "e-01", account = "a-01", install = "i-01" }
   ```

1. Run `skills report`, then `skills export --json` from the account that ran the linker.
   The export contains the last complete report and does not run a check.
   Compare its `facts` with a direct `skills verify --json` using the same checkout, revision, and manifest.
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

1. Place the trusted manifest under `manifestDir` as `<commit>.json`.
   Copy the same manifest to the reporter when you change its approved revision.
   The collector checks the manifest's ID before it uses an installed result.
   If the manifest is missing or does not match the report, the collector can still compare the checkout revision.

   The collector fetches `refs/heads/main` from the public Skills repo into its own Git cache.
   Set `upstream` and `ref` at the top of `fleet.toml` if you use a different trusted source.
   To keep an account at a fixed revision, set `pin` in its account entry to the full commit ID.

1. Run `skills refresh`, then `skills status --json`.
   After the first successful refresh, schedule it on the collector.
   Do not schedule it on each reader.

## Read a collection without the network

Run `skills status --json` on the collector.
It reads the last committed cycle from `fleet.sqlite` in the state directory.
It does not read enrollment files, fetch a ref, or run SSH.

- Read `desired.current` for the last resolved target.
  When a refresh cannot reach upstream, it sets `desired.current` to null and keeps the earlier target in `desired.lastResolved`.
- Read `comparison.checkout` and `comparison.installed` separately.
  `comparison.behind` is a count only when the Git cache can prove the relation.
- Read `collection` for the result of the last attempt and `last.receivedAt` for the last accepted report.
  A replay, bad sample time, or failed route does not move that timestamp.
  Once a report expires, read its facts as history, not as the account's current state.

## Related topics

- [Verify a Skills installation](verify-installation.md)
- [The skills config](config.md)
