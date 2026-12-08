import { Config, Effect, Option } from "effect";
import { ChildProcess } from "effect/process";
import { attempt, unlessAbsent } from "../platform/files";
import { parseCommit } from "./checkout";
import type { Fleet } from "./monitor-config";
import { captureWithin } from "./monitor-process";

const upstreamOf = (fleet: Fleet) => fleet.upstream ?? "https://github.com/avi2d/skills.git";
const refOf = (fleet: Fleet) => fleet.ref ?? "refs/heads/main";
const cacheRef = "refs/skills/target";

const targetGit = Effect.fnUntraced(function* (cache: string, args: readonly string[], seconds?: number) {
  const path = yield* Config.String("PATH").pipe(Config.withDefault("/usr/bin:/bin"));
  return yield* captureWithin(ChildProcess.make(
    "git", ["--no-replace-objects", "--git-dir", cache, ...args],
    {
      stdin: "ignore", stderr: "ignore", forceKillAfter: "1 second",
      env: { PATH: path, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" },
    },
  ), 4 * 1024, seconds ?? 5);
});

export const sourceKey = (fleet: Fleet): string => JSON.stringify([upstreamOf(fleet), refOf(fleet)]);

const ensureCache = Effect.fnUntraced(function* (cache: string) {
  const existing = yield* unlessAbsent(attempt(cache, (fs) => fs.stat(cache))).pipe(Effect.option, Effect.map(Option.flatten));
  if (Option.isNone(existing)) {
    const created = yield* targetGit(cache, ["init", "--bare", "--quiet"]);
    if (!Option.exists(created, ({ code }) => code === 0)) return false;
  }
  return true;
});

export const resolveTarget = Effect.fnUntraced(function* (fleet: Fleet, cache: string) {
  if (!(yield* ensureCache(cache))) return null;
  const fetched = yield* targetGit(cache, [
    "fetch", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules",
    "--", upstreamOf(fleet), `+${refOf(fleet)}:${cacheRef}`,
  ], 20);
  if (!Option.exists(fetched, ({ code }) => code === 0)) return null;
  const resolved = yield* targetGit(cache, ["rev-parse", "--verify", `${cacheRef}^{commit}`]);
  return Option.getOrNull(Option.flatMap(Option.filter(resolved, ({ code }) => code === 0), ({ stdout }) => parseCommit(stdout.trim())));
});

export const fetchRevision = Effect.fnUntraced(function* (fleet: Fleet, cache: string, commit: string) {
  if (!(yield* ensureCache(cache))) return false;
  const existing = yield* targetGit(cache, ["cat-file", "-e", `${commit}^{commit}`]);
  if (Option.exists(existing, ({ code }) => code === 0)) return true;
  const fetched = yield* targetGit(cache, [
    "fetch", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules",
    "--", upstreamOf(fleet), commit,
  ], 20);
  return Option.exists(fetched, ({ code }) => code === 0);
});

export const relation = Effect.fnUntraced(function* (cache: string, head: string | null, target: string | null) {
  if (head === null || target === null) return { relation: "unknown", behind: null } as const;
  if (head === target) return { relation: "equal", behind: 0 } as const;
  const shallow = yield* targetGit(cache, ["rev-parse", "--is-shallow-repository"]);
  if (!Option.exists(shallow, ({ code, stdout }) => code === 0 && stdout.trim() === "false")) {
    return { relation: "unknown", behind: null } as const;
  }
  const counts = yield* targetGit(cache, ["rev-list", "--left-right", "--count", `${head}...${target}`]);
  const match = Option.isSome(counts) && counts.value.code === 0 ? /^(\d+)\s+(\d+)$/.exec(counts.value.stdout.trim()) : null;
  if (match === null) return { relation: "unknown", behind: null } as const;
  const ahead = Number(match[1]);
  const behind = Number(match[2]);
  if (ahead === 0 && Number.isSafeInteger(behind) && behind > 0) return { relation: "behind", behind } as const;
  if (behind === 0 && ahead > 0) return { relation: "ahead", behind: null } as const;
  return { relation: "diverged", behind: null } as const;
});
