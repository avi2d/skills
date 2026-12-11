import { homedir } from "node:os";
import { Effect, Option } from "effect";
import { ChildProcess } from "effect/process";
import { fileFailure } from "../platform/failures";
import { entriesOf, entryAt, outputOf, unlessAbsent } from "../platform/files";

const SCP_ADDRESS = /^[^@/\s]+@([^:/\s]+):(.+)$/;
const URL_SCHEMES = new Set(["https:", "http:", "ssh:", "git:"]);
const ORIGINS_AT_ONCE = 8;

const hostAndPathOf = (address: string): readonly [host: string, path: string] | undefined => {
  const [, host, path] = SCP_ADDRESS.exec(address) ?? [];
  if (host !== undefined && path !== undefined) return [host, path];
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return URL_SCHEMES.has(url.protocol) ? [url.hostname, url.pathname] : undefined;
};

export const repositoryOf = (address: string): string | undefined => {
  const parts = hostAndPathOf(address.trim());
  if (parts === undefined) return undefined;
  const segments = parts[1].split("/").filter((segment) => segment !== "");
  const last = segments.pop()?.replace(/\.git$/, "");
  if (last === undefined || last === "" || segments.length === 0) return undefined;
  return [parts[0], ...segments, last].join("/").toLowerCase();
};

export type Checkouts = ReadonlyMap<string, readonly string[]>;

const repositoryAt = (checkout: string) =>
  outputOf(ChildProcess.make("git", ["-C", checkout, "remote", "get-url", "origin"], { stdin: "ignore" })).pipe(
    Effect.map(({ code, stdout }) => (code === 0 ? repositoryOf(stdout) : undefined)),
    Effect.mapError((error) => fileFailure(checkout, error.cause ?? error)),
  );

export const checkoutsUnder = Effect.fnUntraced(function* (folder: string) {
  const entries = Option.getOrElse(yield* unlessAbsent(entriesOf(folder)), () => []);
  const folders = entries.filter(({ entry }) => entry.kind === "directory").map(({ name }) => `${folder}/${name}`);
  const gitFolders = yield* Effect.filter(folders, (path) => unlessAbsent(entryAt(`${path}/.git`)).pipe(Effect.map(Option.isSome)));
  const found = yield* Effect.forEach(
    gitFolders,
    (path) => repositoryAt(path).pipe(Effect.map((repository) => ({ path, repository }))),
    { concurrency: ORIGINS_AT_ONCE },
  );
  const checkouts = new Map<string, string[]>();
  for (const { path, repository } of found) {
    if (repository !== undefined) checkouts.set(repository, [...(checkouts.get(repository) ?? []), path]);
  }
  return checkouts satisfies Checkouts;
});

export const checkoutsInProjects = Effect.suspend(() => checkoutsUnder(`${homedir()}/Projects`));
