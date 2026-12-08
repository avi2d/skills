import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import { ConfigProvider, Effect, Option, Path, Schema } from "effect";
import { DEFAULT_GENERATED_ROOT, embeddedBuildOf, ENTRY, INDEX, readGeneratedRoot } from "../generate/bundle";
import { active, DISPATCHERS, emitted } from "../generate/generate";
import { hub, hubUnder } from "../generate/hub";
import { linksUnder, MERGED, CLAUDE_CONFIG_GRAFT } from "../generate/link";
import { noMistakesConfigOf, noMistakesConfigUnder, noMistakesYaml } from "../generate/no-mistakes-config";
import { UserConfigSource } from "../generate/user-config";
import { FileFailure } from "../platform/failures";
import { entryAt } from "../platform/files";
import { main } from "../platform/platform";
import { parseCommit, readCheckout } from "./checkout";
import { canonicalJson, decodeSettings, digest, DispatcherIdentities, managedDigest, TEMPLATE_HOME, TEMPLATE_GRAFT, type Manifest } from "./manifest";
import { fileDigest, realPath, textAt, treeDigests } from "./read-files";

const dispatcherIdentities = Effect.fnUntraced(function* (files: ReadonlyMap<string, Uint8Array>, generated: string) {
  const pairs = yield* Effect.forEach(DISPATCHERS, ({ harness, bundle }) => Effect.gen(function* () {
    const dir = `${generated}/${bundle.dir}`;
    const entry = files.get(`${dir}/${ENTRY}`);
    const index = files.get(`${dir}/${INDEX}`);
    const buildId = entry === undefined ? undefined : embeddedBuildOf(entry);
    if (buildId === undefined || index === undefined) {
      return yield* new FileFailure({ path: dir, message: "The generated Dispatcher lacks a load identity." });
    }
    return [harness, { buildId, indexDigest: yield* digest(index) }] as const;
  }));
  return yield* Schema.decodeUnknownEffect(DispatcherIdentities)(Object.fromEntries(pairs)).pipe(
    Effect.mapError(() => new FileFailure({ path: generated, message: "Expected one load identity per Dispatcher." })),
  );
});

const build = Effect.fnUntraced(function* (repo: string, commit: string) {
  const generated = yield* readGeneratedRoot;
  const hubTarget = hubUnder(generated);
  const yamlTarget = noMistakesConfigUnder(generated);
  const root = `${repo}/`;
  const { bodies, profiles, dormant } = yield* active(root);
  const files = yield* emitted(root, bodies, profiles, dormant);
  const hubHomes: string[] = [];
  const links: Manifest["links"][number][] = [];
  for (const [home, target] of Object.entries(linksUnder(generated))) {
    if (target === hubTarget) {
      hubHomes.push(home);
      continue;
    }
    if (target === yamlTarget) continue;
    const inBundle = [...files].filter(([name]) => name.startsWith(`${target}/`));
    if (inBundle.length > 0) {
      const hashes = yield* Effect.forEach(inBundle, ([name, bytes]) => digest(bytes).pipe(
        Effect.map((hash) => [name.slice(target.length + 1), hash] as const),
      ));
      links.push({ home, target, bytes: { kind: "tree", files: Object.fromEntries(hashes) } });
    } else {
      const path = `${root}${target}`;
      const entry = yield* entryAt(path);
      if (entry.kind === "directory") links.push({ home, target, bytes: { kind: "tree", files: yield* treeDigests(path) } });
      else if (entry.kind === "file") links.push({ home, target, bytes: { kind: "file", digest: yield* fileDigest(path) } });
      else return yield* new FileFailure({ path, message: "A manifest source must be a regular file or directory." });
    }
  }

  const members = yield* Effect.forEach([...(yield* hub(bodies, dormant))], ([name, target]) =>
    treeDigests(`${root}${target}`).pipe(Effect.map((hashes) => ({ name, target, files: hashes }))),
  );
  const merged = yield* Effect.forEach(Object.entries(MERGED), ([home, { ownKeys, from }]) =>
    Effect.gen(function* () {
      const source = yield* decodeSettings(yield* textAt(`${root}${from}`));
      return { home, ownKeys, digest: yield* managedDigest(source, (key) => !ownKeys.includes(key)) };
    }),
  );
  const { from, keys } = CLAUDE_CONFIG_GRAFT;
  const graftSource = yield* decodeSettings(yield* textAt(`${root}${from}`));
  const graft = { keys, digest: yield* managedDigest(graftSource, (key) => keys.includes(key)) };

  const yamlHome = Object.entries(linksUnder(generated)).find(([, target]) => target === yamlTarget)?.[0];
  if (!yamlHome) return yield* new FileFailure({ path: yamlTarget, message: "The link map is missing its generated settings link." });
  const defaultDigest = yield* digest(yield* noMistakesYaml(noMistakesConfigOf(TEMPLATE_HOME)));
  const graftedDigest = yield* digest(yield* noMistakesYaml(noMistakesConfigOf(TEMPLATE_HOME, { claudeConfigDirs: [TEMPLATE_GRAFT] })));
  return {
    version: "skills.manifest.v1", commit, links, dispatchers: yield* dispatcherIdentities(files, generated), hub: { home: hubHomes, target: hubTarget, members }, merged, graft,
    localYaml: { home: yamlHome, target: yamlTarget, defaultDigest, graftedDigest },
  } satisfies Manifest;
});

const manifest = Effect.gen(function* () {
  const commit = parseCommit(process.argv[2]);
  if (Option.isNone(commit) || process.argv.length !== 3) {
    return yield* new FileFailure({ path: "manifest", message: "Usage: bun src/monitor/build-manifest.ts COMMIT" });
  }
  const path = yield* Path.Path;
  const source = yield* realPath(path.resolve(import.meta.dir, "../.."));
  if (Option.isNone(source)) return yield* new FileFailure({ path: "manifest", message: "No trusted source checkout was found." });
  const repo = source.value;
  const badSource = new FileFailure({ path: "manifest", message: "Build from a clean, trusted checkout of the requested commit." });
  const before = yield* readCheckout(repo);
  if (before.head !== commit.value || before.dirty !== false) return yield* badSource;
  if ((yield* textAt(`${repo}/.bun-version`)).trim() !== process.versions.bun) {
    return yield* new FileFailure({ path: "manifest", message: "Run the Bun version pinned in .bun-version." });
  }
  const built = yield* build(repo, commit.value).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { SKILLS_GENERATED_ROOT: DEFAULT_GENERATED_ROOT, HOME: TEMPLATE_HOME } })),
    Effect.provideService(UserConfigSource, Effect.succeed({})),
  );
  const after = yield* readCheckout(repo);
  if (after.head !== before.head || after.dirty !== false) return yield* badSource;
  console.log(canonicalJson(built));
});

if (import.meta.main) main(manifest.pipe(Effect.provide(BunCrypto.layerDigest)));
