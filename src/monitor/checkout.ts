import { Config, Effect, Option, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { outputOf } from "../platform/files";

export const Commit = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/));

export const parseCommit = Schema.decodeUnknownOption(Commit);

const readGit = (repo: string, path: string, args: readonly string[]) =>
  outputOf(ChildProcess.make(
    "git",
    ["--no-optional-locks", "--no-replace-objects", "--no-lazy-fetch", "-c", "core.fsmonitor=false", ...args],
    { cwd: repo, env: { PATH: path, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdin: "ignore" },
  )).pipe(Effect.option, Effect.timeoutOption("5 seconds"), Effect.map(Option.flatten));

export const unavailableCheckout = { head: null, detached: null, dirty: null };

export const readCheckout = Effect.fnUntraced(function* (repo: string) {
  const path = yield* Config.String("PATH").pipe(Effect.option, Effect.map(Option.getOrElse(() => "/usr/bin:/bin")));
  const top = yield* readGit(repo, path, ["rev-parse", "--show-toplevel"]);
  if (!Option.exists(top, ({ code, stdout }) => code === 0 && stdout.replace(/\n$/, "") === repo)) return unavailableCheckout;

  const rev = yield* readGit(repo, path, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const head = Option.getOrNull(Option.flatMap(
    Option.filter(rev, ({ code }) => code === 0),
    ({ stdout }) => parseCommit(stdout.trim()),
  ));
  if (head === null) return unavailableCheckout;

  const branch = yield* readGit(repo, path, ["symbolic-ref", "--quiet", "HEAD"]);
  const detached = Option.match(branch, { onNone: () => null, onSome: ({ code }) => code === 1 ? true : code === 0 ? false : null });

  // Status may run a clean filter from the checkout config. Do not run it to learn whether the checkout is dirty.
  const filters = yield* readGit(repo, path, ["config", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|process|required)$"]);
  if (!Option.exists(filters, ({ code }) => code === 1)) return { head, detached, dirty: null };
  const status = yield* readGit(repo, path, ["status", "--porcelain=v1", "--untracked-files=normal", "--ignore-submodules=all"]);
  const dirty = Option.match(status, { onNone: () => null, onSome: ({ code, stdout }) => code === 0 ? stdout !== "" : null });
  return { head, detached, dirty };
});
