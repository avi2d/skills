---
kind: how-to
---
# Verify a skills installation

Use `skills verify` to check a checkout and the files it linked into your home.
The verifier does not fetch, generate, link, or start a harness.

## Before you begin

- A checkout you installed with [Install and uninstall skills](install.md).
- Git with `--no-lazy-fetch` support and the Bun version pinned in `.bun-version`.
- The full commit ID you approved, from a source other than the checkout you want to check.

## Build the verifier and manifest

To build the reference independently of the installation:

1. Clone the public Skills repository into a separate, trusted directory.
   Use a release that contains the verifier to build the executable.
1. Run `bun install --frozen-lockfile` in the trusted checkout.
1. Build the executable outside both checkouts.
   From the trusted checkout, run:

   ```sh
   mkdir -p "$HOME/.local/bin"
   bun run skills:build --outfile "$HOME/.local/bin/skills"
   ```

1. In the trusted checkout, check out the full commit you approved and install its locked dependencies.
   The commit must contain the manifest builder.
1. Write the manifest outside the checkout that you want to check.
   Set `REVISION` to the approved commit ID, then run:

   ```sh
   mkdir -p "$HOME/.config/skills"
   bun run --silent skills:manifest "$REVISION" > "$HOME/.config/skills/manifest.json"
   ```

Keep the verifier and manifest where you control who can replace them.
Do not take either from the installation you want to check.
Use the same approved revision and locked Bun version to rebuild the manifest.

## Check the installation

Run the verifier as the account that ran the linker.
Pass absolute paths to the installed checkout and the trusted manifest.
For example, if you installed from `$HOME/src/skills`, run:

```sh
"$HOME/.local/bin/skills" verify --json \
  --checkout "$HOME/src/skills" \
  --revision "$REVISION" \
  --manifest "$HOME/.config/skills/manifest.json"
```

The command exits zero when it prints a `skills.verify.v1` document.
Read the `checkout` and `installed` results separately.
A result of `current` means the check matched, `stale` means it found a difference, and `unknown` means it could not compare.
A dirty checkout does not prove an update failed.
The verifier does not count commits or tell you what a running harness loaded.
[Check what a Skills session loaded](check-session-loads.md) compares what each launch read.

Match the link, Hub, and merged settings arrays by position in the manifest.
It checks the managed Hub links and files without counting unrelated entries as drift.
It ignores keys the linker leaves to pi or to each Claude Code profile.
Match the `grafts` array by position in `claudeConfigDirs` in [the skills config](config.md).
The verifier checks the files the linker manages, not settings from project overrides or other harness roots.

If the manifest is absent, malformed, or for the wrong commit, `installed` is `null`.
The `checkout` result still compares the checkout's commit ID with `--revision`.
The document contains no paths from the account, settings values, or instruction text.

## Related topics

- [Install and uninstall skills](install.md)
- [The link map](links.md)
