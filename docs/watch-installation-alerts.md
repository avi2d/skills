---
kind: how-to
---
# Watch Skills installation alerts

Use the alert journal to tell when a problem started and what proved it cleared.
Use a separate observer to tell when the collector stopped committing cycles.

## Before you begin

- A working collector and at least one reporter, as [Collect Skills installation reports](collect-installation-reports.md) describes.
- For an independent health check, a second host with Skills and read access to the collector's heartbeat.

## Read alerts on the collector

1. Run `skills status --json` for the present assessments and the open episodes.
   The account status follows this order: `not_monitored`, `silent`, `blocked`, `stale`, `unknown`, and `current`.
   A blocked account can still show checkout lag.
   An expired sample cannot prove a comparison, even if the account has reported recently enough not to be silent.
2. Run `skills alerts --jsonl --after 0` to start from the beginning of the journal.
   Each call reads up to 100 events in cursor order.
   After handling an event, save its `cursor`.
   Pass the saved cursor as `--after` the next time.
   Use `eventId` to ignore an event you already handled.
3. If the command reports an expired cursor, read `activeEpisodes` from `skills status --json` and resume from its `eventCursor`.
   The journal keeps the last 10,000 events per producer.
   For a peer health journal, recover from `skills health --json` instead.

Each producer has its own cursor.
Keep the state directory between runs.
Set `producerId` in `fleet.toml` before the first refresh if you use more than one collector.
The default ID is `collector`.
Use opaque IDs, not names or addresses.

## Understand when Skills opens and closes an alert

| Finding | Opens | Closes |
| --- | --- | --- |
| Checkout or installed mismatch | After 30 minutes of fresh mismatch evidence, when a new report confirms it. | A new report matches. |
| Confirmed dirty update refusal | As soon as a fresh report confirms it. | A new report shows a clean checkout. |
| Missing reports | 15 minutes after enrollment or the last accepted report. | Skills accepts a new report. |
| Unavailable desired source or manifest | After 15 minutes without a good result. | Skills resolves the source or builds the manifest again. |
| Unavailable collector | A peer observes 15 minutes without a new heartbeat. | The peer sees a newer, fresh heartbeat. |
| Active launch loaded a mismatch | A fresh report confirms that the installed files are current and the latest receipt does not match the target. | A fresh report confirms a match for that launch. |
| Active launch missing a receipt | A fresh report still has no receipt 15 minutes after the launch started. | A fresh report has a receipt for that launch. |

Matching or unknown evidence resets a pending mismatch timer.
Silence, replay, or an unavailable target does not close an open mismatch.
Removing or excluding a scope closes its episodes as `scope_removed`, not as a proved fix.
A checkout mismatch appears in status before it qualifies for an alert.
A confirmed launch exit closes its episodes as `scope_ended`.
An unproved exit does not clear them.
A deliberate launch retirement closes its episodes as `scope_retired`, not as an exit or match.
A stale receipt opens a load mismatch only when a fresh report confirms the installed files match the target.
If the installed files stop matching, that does not close an open load mismatch.
[Check what a Skills session loaded](check-session-loads.md) explains what makes a receipt valid.

If your update command refused to run because the checkout was dirty, run `skills report --blocked update_refused_dirty` on that account.
Run it only after a confirmed refusal.
A dirty checkout alone is not evidence that an update failed.
The normal reporter carries the cause forward until it verifies a clean checkout.
The command does not update or repair the checkout.

If several report routes share a transport that can fail, set the same opaque `routeGroup` on their entries in `fleet.toml`.
If all reads in the group fail at the route and a report deadline passes, Skills opens one route alert.
It opens no separate alert for each silent account.
Status labels the silent accounts with `suppressedBy`.
If the route works for another account in the group, Skills can alert on silence at the account level.

To defer new collector alerts until maintenance ends, set `maintenanceUntil` in `fleet.toml` to a UTC timestamp string with milliseconds.
This does not hide the findings or close open episodes.
The collector opens an alert after that time only if the finding still qualifies.

## Check the collector from a second host

1. Run `skills heartbeat --json` on the collector.
   It returns the producer ID and time of the last committed cycle, not the time you ran the read.
2. On the second host, create `health.toml` in the Skills config directory.

   ```toml
   collectorId = "collector"
   producerId = "peer-01"
   route = { kind = "ssh", host = "skills-heartbeat-example" }
   ```

   Pin the server's host key and use a dedicated SSH key restricted to the full path to the Skills executable followed by `heartbeat --json`.
   Use the same forced command and key restrictions as for a report route.
   If a separate trusted process delivers the heartbeat as a file, you can use `route = { kind = "file", path = "/home/example/heartbeat.json" }` instead.
   Replace the file atomically.
3. Give the observer its own state directory with `SKILLS_MONITOR_STATE`.
   Run `skills health --json` to check the route without writing an event.
   Schedule `skills health --json --record` every five minutes to write health events.
   Read them with `skills alerts --jsonl --after CURSOR` in the observer's state directory, using its separate cursor.

A failed health read makes the collector unknown before its deadline.
A heartbeat read after that deadline does not prove recovery unless the collector committed a new cycle.
The observer does not take over collection.
If both the collector and the observer stop, neither can send an alert.

## Related topics

- [Collect Skills installation reports](collect-installation-reports.md)
- [Verify a Skills installation](verify-installation.md)
