import { Schema } from "effect";

export const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export const Identity = Schema.Struct({ machine: Label, environment: Label, account: Label, install: Label });
export type Identity = typeof Identity.Type;
export const scopeKey = ({ machine, environment, account, install }: Identity): string => [machine, environment, account, install].join("/");
export const Instant = Schema.String.check(Schema.makeFilter((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}));
