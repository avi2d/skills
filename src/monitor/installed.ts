import { Effect, Equal, Option, Path } from "effect";
import { ENTRY, INDEX } from "../generate/bundle";
import { claudeSettingsIn } from "../generate/link";
import { readUserConfig } from "../generate/user-config";
import { ABSENT, type FileFailure } from "../platform/failures";
import { entriesOf, entryAt } from "../platform/files";
import { decodeSettings, digest, managedDigest, TEMPLATE_GRAFT, TEMPLATE_HOME, type Manifest } from "./manifest";
import { fileDigest, linkedTo, realPath, textAt, treeDigests } from "./read-files";

const current = { status: "current" } as const;
const unknown = { status: "unknown", reason: "unreadable" } as const;
const stale = (reason: "missing" | "wrong_target" | "bytes_mismatch" | "settings_mismatch" | "hub_membership_mismatch") =>
  ({ status: "stale", reason }) as const;

type Finding = typeof current | typeof unknown | ReturnType<typeof stale>;

const compare = (matches: boolean, reason: Parameters<typeof stale>[0]): Finding => matches ? current : stale(reason);

const checkedFile = <R>(effect: Effect.Effect<Finding, FileFailure, R>) =>
  effect.pipe(Effect.catchTag("FileFailure", ({ code }) => Effect.succeed(code === ABSENT ? stale("missing") : unknown)));

const checkLink = (path: string, target: string) =>
  checkedFile(linkedTo(path, target).pipe(Effect.map((linked) => compare(linked, "wrong_target"))));

const bytesMatch = (path: string, expected: string) =>
  checkedFile(fileDigest(path).pipe(Effect.map((found) => compare(found === expected, "bytes_mismatch"))));

const treeMatches = (path: string, expected: Readonly<Record<string, string>>) =>
  checkedFile(treeDigests(path).pipe(Effect.map((found) => compare(Equal.equals(found, expected), "bytes_mismatch"))));

const indeterminateTarget = { status: "unknown", reason: "target_not_verified" } as const;

const inspectLink = Effect.fnUntraced(function* (repo: string, home: string, link: Manifest["links"][number]) {
  const dest = `${home}/${link.home}`;
  const target = `${repo}/${link.target}`;
  const linkState = yield* checkLink(dest, target);
  const contents = linkState.status !== "current" ? indeterminateTarget
    : link.bytes.kind === "file" ? yield* bytesMatch(dest, link.bytes.digest)
    : yield* treeMatches(dest, link.bytes.files);
  const entryDigest = link.bytes.kind === "tree" ? link.bytes.files[ENTRY] : undefined;
  const indexDigest = link.bytes.kind === "tree" ? link.bytes.files[INDEX] : undefined;
  const dispatcher = entryDigest !== undefined && indexDigest !== undefined ? {
    entry: linkState.status === "current" ? yield* bytesMatch(`${dest}/${ENTRY}`, entryDigest) : indeterminateTarget,
    index: linkState.status === "current" ? yield* bytesMatch(`${dest}/${INDEX}`, indexDigest) : indeterminateTarget,
  } : undefined;
  return { link: linkState, contents, ...(dispatcher === undefined ? {} : { dispatcher }) };
});

const memberLink = Effect.fnUntraced(function* (repo: string, dir: string, member: Manifest["hub"]["members"][number]) {
  const dest = `${dir}/${member.name}`;
  const link = yield* checkLink(dest, `${repo}/${member.target}`);
  return link.status === "current"
    ? yield* treeMatches(dest, member.files)
    : link;
});

const checkMembership = Effect.fnUntraced(function* (repo: string, dir: string, expected: Manifest["hub"]["members"]) {
  const names = new Set(expected.map(({ name }) => name));
  const path = yield* Path.Path;
  return yield* checkedFile(
    entriesOf(dir).pipe(Effect.map((members) => compare(!members.some(({ name, entry }) =>
      entry.kind === "link" && !names.has(name) && path.resolve(dir, entry.points).startsWith(`${repo}/`),
    ), "hub_membership_mismatch"))),
  );
});

const readHub = Effect.fnUntraced(function* (repo: string, home: string, hub: Manifest["hub"]) {
  const links = yield* Effect.forEach(hub.home, (relative) => checkLink(`${home}/${relative}`, `${repo}/${hub.target}`));
  const accessibleHome = hub.home.find((_, id) => links[id]?.status === "current");
  if (accessibleHome === undefined) return { links, membership: indeterminateTarget, members: null };
  const dir = `${home}/${accessibleHome}`;
  return {
    links,
    membership: yield* checkMembership(repo, dir, hub.members),
    members: yield* Effect.forEach(hub.members, (member) => memberLink(repo, dir, member)),
  };
});

const settingsAt = Effect.fnUntraced(function* (path: string, expected: string, manage: (key: string) => boolean) {
  return yield* checkedFile(Effect.gen(function* () {
    const entry = yield* entryAt(path);
    if (entry.kind !== "file") return stale("wrong_target");
    const resolved = yield* realPath(path);
    if (Option.isNone(resolved)) return stale("missing");
    if (resolved.value !== path) return stale("wrong_target");
    const parsed = yield* decodeSettings(yield* textAt(path)).pipe(Effect.option);
    if (Option.isNone(parsed)) return stale("settings_mismatch");
    return compare((yield* managedDigest(parsed.value, manage)) === expected, "settings_mismatch");
  }));
});

const localSettings = Effect.fnUntraced(function* (repo: string, home: string, configuredHome: string, spec: Manifest["localYaml"], profile: string | undefined) {
  const dest = `${home}/${spec.home}`;
  const link = yield* checkLink(dest, `${repo}/${spec.target}`);
  if (link.status !== "current") return { link, contents: indeterminateTarget };
  const contents = yield* checkedFile(Effect.gen(function* () {
    const text = yield* textAt(dest);
    const prefix = (value: string) => JSON.stringify(`${value}/`).slice(0, -1);
    if (configuredHome !== TEMPLATE_HOME && text.includes(prefix(TEMPLATE_HOME))) return stale("settings_mismatch");
    const profilesNormalized = profile === undefined ? text : text.replaceAll(
      JSON.stringify(`${configuredHome}/${profile}`), JSON.stringify(`${configuredHome}/${TEMPLATE_GRAFT}`),
    );
    const normalized = profilesNormalized.replaceAll(prefix(configuredHome), prefix(TEMPLATE_HOME));
    return compare((yield* digest(normalized)) === (profile === undefined ? spec.defaultDigest : spec.graftedDigest), "settings_mismatch");
  }));
  return { link, contents };
});

export const readInstalled = Effect.fnUntraced(function* (repo: string, home: string, configuredHome: string, manifest: Manifest) {
  const path = yield* Path.Path;
  const config = yield* readUserConfig.pipe(Effect.option);
  const profiles = Option.map(config, ({ claudeConfigDirs = [] }) => claudeConfigDirs);
  const grafts = Option.isNone(profiles) ? null : yield* Effect.forEach(profiles.value, (dir) =>
    settingsAt(path.resolve(home, claudeSettingsIn(dir)), manifest.graft.digest, (key) => manifest.graft.keys.includes(key)),
  );
  return {
    links: yield* Effect.forEach(manifest.links, (link) => inspectLink(repo, home, link)),
    hub: yield* readHub(repo, home, manifest.hub),
    merged: yield* Effect.forEach(manifest.merged, ({ home: rel, ownKeys, digest: expected }) =>
      settingsAt(`${home}/${rel}`, expected, (key) => !ownKeys.includes(key)),
    ),
    grafts,
    localSettings: Option.isNone(profiles) ? null : yield* localSettings(repo, home, configuredHome, manifest.localYaml, profiles.value[0]),
  };
});
