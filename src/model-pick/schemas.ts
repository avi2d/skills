import { Schema } from "effect";

const Text = Schema.String.check(Schema.isNonEmpty());
const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const Probability = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const Model = Schema.String.check(Schema.isPattern(/^[a-z0-9-]+\/.+$/));

export const providerOf = (model: string): string => model.slice(0, model.indexOf("/"));
export const idOf = (model: string): string => model.slice(model.indexOf("/") + 1);

export const DEFAULT_RULE = "default";

const Candidate = Schema.Struct({
  model: Model,
  effort: Schema.optionalKey(Text),
  floor: Schema.optionalKey(Percent),
  scope: Schema.optionalKey(Text),
});
export type Candidate = typeof Candidate.Type;

const Candidates = Schema.NonEmptyArray(Candidate);

const Rule = Schema.Struct({
  id: Text,
  when: Text,
  approval: Schema.optionalKey(Schema.Literal("person")),
  use: Candidates,
});

export const DispatchMap = Schema.Struct({
  classifier: Schema.Struct({ model: Model, threshold: Probability }),
  quota: Schema.Struct({ command: Schema.NonEmptyArray(Text), floorPercent: Percent }),
  accounts: Schema.Record(Schema.String, Schema.Struct({ subquo: Text, account: Schema.optionalKey(Text) })),
  rules: Schema.Array(Rule),
  default: Candidates,
}).check(
  Schema.makeFilter(({ rules }) => {
    const repeated = rules.find((rule, i) => rules.findIndex(({ id }) => id === rule.id) !== i);
    return repeated === undefined || `the rule id "${repeated.id}" repeats`;
  }),
  Schema.makeFilter(({ rules }) => !rules.some(({ id }) => id === DEFAULT_RULE) || `the rule id "${DEFAULT_RULE}" names the default list`),
  Schema.makeFilter(({ accounts, rules, default: fallback }) => {
    const orphan = [...rules.flatMap(({ use }) => use), ...fallback].find(({ model }) => accounts[providerOf(model)] === undefined);
    return orphan === undefined || `no account for the provider of "${orphan.model}"`;
  }),
);
export type DispatchMap = typeof DispatchMap.Type;

const Window = Schema.Union([
  Schema.Struct({ id: Text, scope: Text, percentLeft: Percent }),
  Schema.Struct({ id: Text, scope: Text, status: Schema.Literal("not_returned"), percentLeft: Schema.Null }),
]);

const QuotaAccount = Schema.Struct({
  provider: Text,
  id: Text,
  observation: Schema.Struct({
    status: Text,
    validUntil: Schema.optionalKey(Schema.NullOr(Text)),
    windows: Schema.optionalKey(Schema.Array(Window)),
  }),
});
export type QuotaAccount = typeof QuotaAccount.Type;

export const Snapshot = Schema.Struct({ accounts: Schema.Array(QuotaAccount) });
