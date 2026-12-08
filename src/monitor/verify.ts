import { Config, Effect, Equal, Option, Path } from "effect";
import { parseCommit, readCheckout, unavailableCheckout } from "./checkout";
import { readInstalled } from "./installed";
import { manifestId, parseManifest, type Manifest } from "./manifest";
import { realPath, textAt } from "./read-files";

const readablePath = (value: string) => realPath(value).pipe(Effect.option, Effect.map(Option.flatten));

const readBaseline = Effect.fnUntraced(function* (file: string, repo: string, commit: string) {
  const path = yield* readablePath(file);
  if (Option.isNone(path) || path.value === repo || path.value.startsWith(`${repo}/`)) return null;
  const baseline = yield* textAt(path.value, 8 * 1024 * 1024).pipe(Effect.flatMap(parseManifest), Effect.option);
  return Option.isSome(baseline) && baseline.value.commit === commit ? baseline.value : null;
});

const configPath = (name: string) => Config.String(name).pipe(Config.withDefault(""), Effect.option, Effect.map(Option.getOrElse(() => "")));

const stillAt = (path: string, expected: string) => readablePath(path).pipe(Effect.map(Option.contains(expected)));

const stableObservation = Effect.fnUntraced(function* <A, R>(read: Effect.Effect<A, never, R>, rootsMatch: Effect.Effect<boolean, never, R>) {
  let last = yield* read;
  for (let check = 0; check < 2; check += 1) {
    const next = yield* read;
    if (Equal.equals(last, next) && (yield* rootsMatch)) return next;
    last = next;
  }
  return null;
});

const checkoutAssessment = (head: string | null, revision: string | null) =>
  head === null || revision === null ? { status: "unknown", reason: "revision_unavailable" } as const
    : head === revision ? { status: "current", reason: null } as const
    : { status: "stale", reason: "revision_mismatch" } as const;

export const verify = Effect.fnUntraced(function* (checkout: string, revision: string | null, baseline: string | Manifest | undefined) {
  const home = yield* configPath("HOME");
  const report = { version: "skills.verify.v1", checkedAt: new Date().toISOString(), revision } as const;
  const before = yield* readablePath(checkout);
  const homeRoot = home.startsWith("/") ? yield* readablePath(home) : Option.none();

  if (Option.isNone(before)) {
    return {
      ...report,
      checkout: { ...unavailableCheckout, status: "unknown", reason: "checkout_unavailable" } as const,
      installed: null, manifestId: null, installedReason: "checkout_unavailable" as const,
    };
  }
  const repo = before.value;
  const manifest = revision === null || baseline === undefined ? null
    : typeof baseline === "string" ? yield* readBaseline(baseline, repo, revision)
    : baseline.commit === revision ? baseline : null;
  const id = manifest === null ? null : yield* manifestId(manifest);
  const rootsMatch = Effect.andThen(stillAt(checkout, repo), (matches) =>
    matches && Option.isSome(homeRoot) ? stillAt(home, homeRoot.value) : Effect.succeed(matches),
  );
  const sample = Effect.gen(function* () {
    const installed = manifest === null || Option.isNone(homeRoot) ? null : yield* readInstalled(repo, homeRoot.value, home, manifest);
    return { installed, git: yield* readCheckout(repo) };
  });
  const observed = yield* stableObservation(sample, rootsMatch);
  if (observed === null) return {
    ...report,
    checkout: { ...unavailableCheckout, status: "unknown", reason: "changed_during_check" } as const,
    installed: null, manifestId: id, installedReason: "changed_during_check" as const,
  };
  return {
    ...report, checkout: { ...observed.git, ...checkoutAssessment(observed.git.head, revision) }, installed: observed.installed, manifestId: id,
    installedReason: observed.installed !== null ? null : manifest === null ? "manifest_unavailable" as const : "home_unavailable" as const,
  };
});

const slots = ["--checkout", "--revision", "--manifest"] as const;

const parseFlags = (args: readonly string[]) => {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const name = slots.find((slot) => slot === args[i]);
    const value = args[i + 1];
    if (name === undefined || value === undefined || flags.has(name)) return null;
    flags.set(name, value);
  }
  const checkout = flags.get("--checkout");
  const revision = parseCommit(flags.get("--revision"));
  const manifestFile = flags.get("--manifest");
  if (checkout === undefined || Option.isNone(revision)) return null;
  return { checkout, revision: revision.value, manifestFile };
};

export const verifyCommand = Effect.fnUntraced(function* (args: readonly string[]) {
  const flags = parseFlags(args);
  const path = yield* Path.Path;
  if (flags === null || !path.isAbsolute(flags.checkout) || (flags.manifestFile !== undefined && !path.isAbsolute(flags.manifestFile))) return false;
  console.log(JSON.stringify(yield* verify(flags.checkout, flags.revision, flags.manifestFile)));
  return true;
});
