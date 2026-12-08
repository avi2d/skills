import { Config, Effect, Option, Path, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Commit } from "./checkout";
import { textAt } from "./read-files";
import { Identity, Instant, Label, scopeKey } from "./report-data";

const Absolute = Schema.String.check(Schema.makeFilter((path) => path.startsWith("/") && !["\0", "\r", "\n"].some((character) => path.includes(character))));
const Alias = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/));
const Ref = Schema.String.check(Schema.isPattern(/^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/));
const Https = Schema.String.check(Schema.isPattern(/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?\/[a-zA-Z0-9._/-]+$/));

export const Route = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("file"), path: Absolute }),
  Schema.Struct({ kind: Schema.Literal("ssh"), host: Alias }),
]);
const Account = Schema.Struct({ scope: Identity, checkout: Absolute, reference: Route });
const Enrollment = Schema.Union([
  Schema.Struct({
    scope: Identity, route: Route, pin: Schema.optionalKey(Commit), routeGroup: Schema.optionalKey(Label),
  }),
  Schema.Struct({ scope: Identity, excluded: Schema.Literal(true) }),
]);
const Fleet = Schema.Struct({
  upstream: Schema.optionalKey(Schema.Union([Https, Absolute])),
  ref: Schema.optionalKey(Ref),
  manifestDir: Absolute,
  producerId: Schema.optionalKey(Label),
  maintenanceUntil: Schema.optionalKey(Instant),
  accounts: Schema.Array(Enrollment).check(Schema.isMaxLength(128)),
}).check(Schema.makeFilter(({ accounts }) => new Set(accounts.map(({ scope }) => scopeKey(scope))).size === accounts.length));
export type Fleet = typeof Fleet.Type;

const Health = Schema.Struct({ collectorId: Label, producerId: Label, route: Route }).check(
  Schema.makeFilter(({ collectorId, producerId }) => collectorId !== producerId),
);

const configPath = (name: string) => Config.String(name).pipe(Effect.option, Effect.map(Option.getOrNull));
export const stateDir = Effect.gen(function* () {
  const path = yield* Path.Path;
  const override = yield* configPath("SKILLS_MONITOR_STATE");
  const xdg = yield* configPath("XDG_STATE_HOME");
  const home = yield* configPath("HOME");
  const folder = override ?? (xdg ? path.join(xdg, "skills/monitor") : home ? path.join(home, ".local/state/skills/monitor") : "");
  if (!path.isAbsolute(folder)) return yield* new MalformedRecord({ message: "Set an absolute Skills state directory." });
  return folder;
});

const readDocument = Effect.fnUntraced(function* <A>(name: string, decode: (input: unknown) => Effect.Effect<A, Schema.SchemaError>) {
  const path = yield* Path.Path;
  const override = yield* configPath("SKILLS_MONITOR_CONFIG");
  const xdg = yield* configPath("XDG_CONFIG_HOME");
  const home = yield* configPath("HOME");
  const folder = xdg ?? (home ? path.join(home, ".config") : "");
  const file = override ?? (path.isAbsolute(folder) ? path.join(folder, "skills", name) : "");
  if (!path.isAbsolute(file)) return yield* new MalformedRecord({ message: "Set an absolute Skills enrollment file." });
  const body = yield* textAt(file, 256 * 1024);
  const invalid = () => new MalformedRecord({ message: `Invalid Skills enrollment (${name}).` });
  const toml = yield* Effect.try({ try: (): unknown => Bun.TOML.parse(body), catch: invalid });
  return yield* decode(toml).pipe(Effect.mapError(invalid));
});

export const accountConfig = readDocument("account.toml", Schema.decodeUnknownEffect(Account, { onExcessProperty: "error" }));
export const fleetConfig = readDocument("fleet.toml", Schema.decodeUnknownEffect(Fleet, { onExcessProperty: "error" }));
export const healthConfig = readDocument("health.toml", Schema.decodeUnknownEffect(Health, { onExcessProperty: "error" }));
