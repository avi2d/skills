import { Config, Effect, FileSystem, Option } from "effect";
import { ChildProcess } from "effect/process";
import { attempt } from "../platform/files";
import { fileFailure } from "../platform/failures";
import { canonicalJson, parseManifest } from "./manifest";
import type { Fleet } from "./monitor-config";
import { captureWithin } from "./monitor-process";
import { textAt } from "./read-files";
import { replaceRecord } from "./replace-record";
import { fetchRevision } from "./target";

const manifestLimit = 8 * 1024 * 1024;
const cacheFile = (dir: string, commit: string) => `${dir}/skills.manifest.v1/${commit}.json`;

const cached = Effect.fnUntraced(function* (file: string, commit: string) {
  const parsed = yield* textAt(file, manifestLimit).pipe(Effect.flatMap(parseManifest), Effect.option);
  if (Option.isNone(parsed) || parsed.value.commit !== commit) return null;
  return parsed.value;
});

const build = Effect.fnUntraced(function* (cache: string, root: string, commit: string) {
  const path = yield* Config.String("PATH").pipe(Config.withDefault("/usr/bin:/bin"));
  const repo = `${root}/source`;
  const home = `${root}/home`;
  yield* attempt(home, (fs) => fs.makeDirectory(home, { mode: 0o700 }));
  const env = {
    PATH: path, HOME: home, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home,
    TMPDIR: root, BUN_TMPDIR: root, BUN_INSTALL_CACHE_DIR: `${root}/cache`,
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
  };
  const run = (command: string, args: readonly string[], cwd: string, limit = 64 * 1024, seconds = 20) =>
    captureWithin(ChildProcess.make(command, args, {
      cwd, env, stdin: "ignore", stderr: "ignore", forceKillAfter: "1 second",
    }), limit, seconds).pipe(Effect.map(Option.filter(({ code }) => code === 0)));
  if (Option.isNone(yield* run("git", ["clone", "--quiet", "--no-checkout", "--shared", "--", cache, repo], root))) return null;
  if (Option.isNone(yield* run("git", ["checkout", "--quiet", "--detach", commit], repo))) return null;
  const version = yield* run("bun", ["--version"], repo);
  if (Option.isNone(version) || version.value.stdout.trim() !== (yield* textAt(`${repo}/.bun-version`)).trim()) return null;
  if (Option.isNone(yield* run("bun", ["install", "--frozen-lockfile", "--ignore-scripts"], repo, 64 * 1024, 120))) return null;
  const output = yield* run("bun", ["--no-env-file", "src/monitor/build-manifest.ts", commit], repo, manifestLimit, 120);
  if (Option.isNone(output)) return null;
  const parsed = yield* parseManifest(output.value.stdout).pipe(Effect.option);
  if (Option.isNone(parsed) || parsed.value.commit !== commit) return null;
  return parsed.value;
});

export const trustedManifest = Effect.fnUntraced(function* (fleet: Fleet, cache: string, state: string, commit: string) {
  const file = cacheFile(fleet.manifestDir, commit);
  const previous = yield* cached(file, commit);
  if (previous !== null) return previous;
  if (!(yield* fetchRevision(fleet, cache, commit))) return null;
  return yield* Effect.scoped(Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({ directory: state, prefix: "manifest-" }).pipe(
      Effect.mapError((error) => fileFailure(state, error.cause ?? error)),
    );
    const manifest = yield* build(cache, root, commit);
    if (manifest === null) return null;
    yield* attempt(fleet.manifestDir, (fs) => fs.makeDirectory(`${fleet.manifestDir}/skills.manifest.v1`, { recursive: true, mode: 0o700 }));
    yield* replaceRecord(file, canonicalJson(manifest));
    return manifest;
  })).pipe(Effect.option, Effect.map(Option.getOrNull));
});
