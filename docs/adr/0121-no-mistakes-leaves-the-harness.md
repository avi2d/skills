---
governs: [src/generate/generate.ts, src/generate/link.ts, src/monitor/build-manifest.ts, src/monitor/installed.ts, scripts/ci-test.sh]
---
# 121. no-mistakes leaves the harness

Date: 2026-12-11

## Status

Accepted.
Supersedes 0114 and 0117: no no-mistakes config is generated.
Supersedes the no-mistakes config part of 0112, the last part of it still in force.

## Context

The owner removed no-mistakes from their machines and no longer pushes through it.
`bun run generate` still wrote `generated/no-mistakes/config.yaml`, `bun run link` linked `~/.no-mistakes/config.yaml` to it, the monitor compared that file against a digest in the manifest, and CI fetched a pinned no-mistakes binary for an e2e test of the config.

## Decision

`src/generate/no-mistakes-config.ts` is deleted with its unit and e2e tests and the test that held its models to a Profile.
`.no-mistakes/config.yaml` joins `RETIRED`, so a link removes the link it made in $HOME.
The manifest no longer records the config, and decoding keeps `localYaml` optional so a manifest built before this still decodes to the same identity.
The monitor no longer checks the installed config, and its report keeps `localSettings` optional so a report from an older checkout still decodes.
CI no longer fetches the no-mistakes binary.
The no-mistakes binary, its daemon and its state in $HOME stay where they are, and removing them is left to the owner.

## Alternatives

Keeping the generator costs a config nobody reads and a CI download on every e2e run.
