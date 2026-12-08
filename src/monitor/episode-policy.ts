import { Schema } from "effect";
import { Episode, alertKey, type Recovered, type Transition } from "./alert-data";
import { Instant } from "./report-data";

export const Pending = Schema.Struct({
  scopeId: Episode.fields.scopeId, cause: Episode.fields.cause,
  since: Instant, validUntil: Schema.NullOr(Instant),
});
export type Pending = typeof Pending.Type;
type Subject = Pick<Episode, "scopeId" | "cause">;
export type Signal = Subject & (
  | { kind: "uncertain" }
  | { kind: "clear"; resolution: Recovered }
  | { kind: "bad"; delayMs: number; sinceIfNew: number; canOpen: boolean; freshness: {
    validUntil: number; receivedAt: number;
  } | null }
);

const iso = (time: number) => new Date(time).toISOString();

const follow = (signal: Extract<Signal, { kind: "bad" }>, before: Pending | undefined) => {
  if (before?.validUntil && signal.freshness && signal.freshness.receivedAt > Date.parse(before.validUntil)) {
    return iso(signal.sinceIfNew);
  }
  return before?.since ?? iso(signal.sinceIfNew);
};

const decision = (signal: Extract<Signal, { kind: "bad" }>, before: Pending | undefined, now: number) => {
  const since = follow(signal, before);
  const { scopeId, cause } = signal;
  if (signal.canOpen && now - Date.parse(since) >= signal.delayMs) {
    return { type: "open", episode: { scopeId, cause, openedAt: iso(now), episodeId: crypto.randomUUID() } } as const;
  }
  return { type: "pending", item: { scopeId, cause, since, validUntil: signal.freshness === null ? null : iso(signal.freshness.validUntil) } } as const;
};

export function evaluateEpisodes(
  active: readonly Episode[], pending: readonly Pending[], signals: readonly Signal[], now: number,
  keepMissing: (episode: Episode) => boolean = () => false,
): {
  transitions: Transition[]; pending: Pending[];
} {
  const transitions: Transition[] = [];
  const next: Pending[] = [];
  const open = new Map(active.map((episode) => [alertKey(episode), episode]));
  const waiting = new Map(pending.map((item) => [alertKey(item), item]));
  for (const signal of signals) {
    const key = alertKey(signal);
    const existing = open.get(key);
    open.delete(key);
    if (existing) {
      if (signal.kind === "clear") transitions.push({ type: "recovery", episode: existing, resolution: signal.resolution });
    } else if (signal.kind === "bad") {
      const nextStep = decision(signal, waiting.get(key), now);
      if (nextStep.type === "pending") next.push(nextStep.item);
      else transitions.push(nextStep);
    }
  }
  for (const episode of open.values()) {
    if (!keepMissing(episode)) transitions.push({ type: "recovery", episode, resolution: "scope_removed" });
  }
  return { transitions, pending: next };
}
