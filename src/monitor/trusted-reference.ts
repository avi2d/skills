import { Effect, Option, Path, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { attempt } from "../platform/files";
import { Commit } from "./checkout";
import { Manifest } from "./manifest";
import { stateDir, type Route } from "./monitor-config";
import { realPath, textAt } from "./read-files";
import { Identity, scopeKey } from "./report-data";
import { remoteRead } from "./report-route";
import { replaceRecord } from "./replace-record";
import { MAX_LAUNCHES, Settlement } from "./session-data";

const limit = 8 * 1024 * 1024;
const envelope = { scope: Identity, revision: Schema.NullOr(Commit), manifest: Schema.NullOr(Manifest) };
const Reference = Schema.Union([
  Schema.Struct({ version: Schema.Literal("skills.reference.v1"), ...envelope, settled: Schema.optionalKey(Schema.Never) }),
  Schema.Struct({
    version: Schema.Literal("skills.reference.v2"), ...envelope,
    settled: Schema.Array(Settlement).check(Schema.isMaxLength(MAX_LAUNCHES)),
  }),
]).check(Schema.makeFilter(({ revision, manifest }) => manifest === null || manifest.commit === revision));
type Reference = typeof Reference.Type;
const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Reference), { onExcessProperty: "error" });
const fileIn = (state: string, scope: Identity) => `${state}/references/${scopeKey(scope)}.json`;

export const publishReference = Effect.fnUntraced(function* (state: string, reference: Reference) {
  const key = scopeKey(reference.scope);
  yield* attempt(state, (fs) => fs.makeDirectory(`${state}/references/${key.slice(0, key.lastIndexOf("/"))}`, { recursive: true, mode: 0o700 }));
  yield* replaceRecord(fileIn(state, reference.scope), JSON.stringify(reference));
});

export const fetchReference = Effect.fnUntraced(function* (route: typeof Route.Type, scope: Identity, checkout: string) {
  const text = yield* route.kind === "ssh"
    ? remoteRead(route.host, `skills reference --json --scope ${scopeKey(scope)}`, limit)
    : Effect.gen(function* () {
      const source = yield* realPath(route.path);
      const installed = yield* realPath(checkout);
      const root = Option.getOrElse(installed, () => checkout);
      const repo = (yield* Path.Path).resolve(root);
      if (Option.isNone(source) || source.value === repo || source.value.startsWith(`${repo}/`)) return Option.none();
      return yield* textAt(source.value, limit).pipe(Effect.option);
    }).pipe(Effect.option, Effect.map(Option.flatten));
  if (Option.isNone(text)) return null;
  const reference = yield* parse(text.value).pipe(Effect.option);
  return Option.isSome(reference) && scopeKey(reference.value.scope) === scopeKey(scope) ? reference.value : null;
});

const identity = Schema.decodeUnknownOption(Identity);

export const referenceCommand = Effect.fnUntraced(function* (key: string) {
  const [machine, environment, account, install, ...extra] = key.split("/");
  const scope = identity({ machine, environment, account, install });
  if (extra.length !== 0 || Option.isNone(scope)) return false;
  const reference = yield* textAt(fileIn(yield* stateDir, scope.value), limit).pipe(Effect.flatMap(parse), Effect.option);
  if (Option.isNone(reference) || scopeKey(reference.value.scope) !== key) {
    return yield* new MalformedRecord({ message: "No trusted reference exists for this Skills scope. Run skills refresh." });
  }
  console.log(JSON.stringify(reference.value));
  return true;
});
