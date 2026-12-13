#!/bin/sh
set -eu
case "${1:?name the tier to test, unit or e2e}" in
  unit) ;;
  e2e)
    scripts/ci-sqlite3.sh
    printf '%s\n' "$RUNNER_TEMP/sqlite" >> "$GITHUB_PATH"
    ;;
  *) exit 2 ;;
esac

mkdir "$RUNNER_TEMP/suite-tmp" "$RUNNER_TEMP/bun-tmp"
printf 'TMPDIR=%s\nBUN_TMPDIR=%s\n' "$RUNNER_TEMP/suite-tmp" "$RUNNER_TEMP/bun-tmp" >> "$GITHUB_ENV"
