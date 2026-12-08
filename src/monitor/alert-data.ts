import { Schema } from "effect";
import { Instant, Label } from "./report-data";

const ScopeId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9/-]{0,239}$/));
const EpisodeId = Schema.String.check(Schema.isPattern(/^[0-9a-f-]{36}$/));
const Cause = Schema.Literals([
  "checkout_mismatch", "installed_mismatch", "update_refused_dirty",
  "report_silent", "route_silent", "target_unavailable", "manifest_unavailable", "collector_unavailable",
  "load_mismatch", "receipt_missing",
]);

export const Episode = Schema.Struct({
  episodeId: EpisodeId, scopeId: ScopeId, cause: Cause, openedAt: Instant,
});
export type Episode = typeof Episode.Type;
export const Recovered = Schema.Literals([
  "matched", "cause_cleared", "report_accepted", "target_resolved", "heartbeat_advanced", "scope_ended", "scope_retired",
]);
export type Recovered = typeof Recovered.Type;
export type Transition = { type: "open"; episode: Episode } | {
  type: "recovery"; episode: Episode; resolution: Recovered | "scope_removed";
};

export const Producer = Schema.Struct({ id: Label, role: Schema.Literals(["collector", "peer"]) });
export type Producer = typeof Producer.Type;

const cursorPattern = /^([a-z0-9][a-z0-9-]{0,47}):(0|[1-9][0-9]{0,15})$/;
export const parseCursor = (value: string): { producer: string; sequence: number } | null => {
  const [, producer, raw] = cursorPattern.exec(value) ?? [];
  const sequence = Number(raw);
  return producer === undefined || !Number.isSafeInteger(sequence) ? null : { producer, sequence };
};

export const alertKey = ({ scopeId, cause }: Pick<Episode, "scopeId" | "cause">): string => `${scopeId}:${cause}`;
export const cursor = (id: string, sequence: number): string => `${id}:${sequence}`;
