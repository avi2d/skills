import { Effect, Schema } from "effect";
import { Digest } from "effect/crypto";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";

const RelativePath = Schema.String.check(Schema.makeFilter((path: string) =>
  !path.includes("\\") && !path.includes("\0") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..")));
export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const DispatcherIdentity = Schema.Struct({ buildId: Sha256, indexDigest: Sha256 });
export const DispatcherIdentities = Schema.Record(Schema.Literals(["pi", "claude-code", "codex"]), DispatcherIdentity);
const Bytes = Schema.Record(RelativePath, Sha256);
const Tree = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), digest: Sha256 }),
  Schema.Struct({ kind: Schema.Literal("tree"), files: Bytes }),
]);
const Link = Schema.Struct({ home: RelativePath, target: RelativePath, bytes: Tree });
const Hub = Schema.Struct({
  home: Schema.Array(RelativePath),
  target: RelativePath,
  members: Schema.Array(Schema.Struct({ name: RelativePath, target: RelativePath, files: Bytes })),
});
const Merged = Schema.Struct({ home: RelativePath, ownKeys: Schema.Array(Schema.String), digest: Sha256 });
const Graft = Schema.Struct({ keys: Schema.Array(Schema.String), digest: Sha256 });
const LocalYaml = Schema.Struct({
  home: RelativePath, target: RelativePath, defaultDigest: Sha256, graftedDigest: Sha256,
});

const envelope = {
  commit: Commit,
  links: Schema.Array(Link),
  hub: Hub,
  merged: Schema.Array(Merged),
  graft: Graft,
  localYaml: LocalYaml,
};
export const Manifest = Schema.Union([
  Schema.Struct({ version: Schema.Literal("skills.manifest.v1"), ...envelope, dispatchers: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({ version: Schema.Literal("skills.manifest.v2"), ...envelope, dispatchers: DispatcherIdentities }),
]);

export type Manifest = typeof Manifest.Type;

export const digest = (data: string | Uint8Array): Effect.Effect<string, never, Digest.Digest> =>
  Digest.Digest.use((crypto) => crypto.digestHex(Digest.sha256, typeof data === "string" ? new TextEncoder().encode(data) : data));

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value);

export function canonicalJson(value: Schema.Json): string {
  const sort = (json: Schema.Json): Schema.Json => {
    if (isJsonArray(json)) return json.map(sort);
    if (json !== null && typeof json === "object") {
      return Object.fromEntries(Object.keys(json).toSorted().map((key) => [key, sort(json[key] ?? null)]));
    }
    return json;
  };
  return JSON.stringify(sort(value));
}

export const manifestId = (manifest: Manifest): Effect.Effect<string, never, Digest.Digest> => digest(canonicalJson({ ...manifest, commit: null }));

const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest), { onExcessProperty: "error" });

export const parseManifest = (text: string): Effect.Effect<Manifest, MalformedRecord> =>
  parse(text).pipe(Effect.mapError(() => new MalformedRecord({ message: "Expected a skills.manifest.v1 or skills.manifest.v2 document." })));

export const managedDigest = (settings: Readonly<Record<string, Schema.Json>>, manage: (key: string) => boolean): Effect.Effect<string, never, Digest.Digest> =>
  digest(canonicalJson(Object.fromEntries(Object.entries(settings).filter(([key]) => manage(key)))));

export const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

export const TEMPLATE_HOME = "/__skills_manifest_home__";
export const TEMPLATE_GRAFT = ".skills-manifest-profile";
