import { expect, test } from "bun:test";
import { type Episode } from "../../src/monitor/alert-data";
import { evaluateEpisodes, type Pending, type Signal } from "../../src/monitor/episode-policy";

const start = Date.parse("2026-01-01T00:00:00.000Z");
const minute = 60_000;
const at = (n: number) => start + n * minute;
const iso = (n: number) => new Date(at(n)).toISOString();
const subject = { scopeId: "m/e/a/i", cause: "checkout_mismatch" } as const;
const waiting = (since: number, until: number): Pending => ({ ...subject, since: iso(since), validUntil: iso(until) });
const mismatch = (now: number, receipt: number, canOpen = true): Signal => ({
  ...subject, kind: "bad", delayMs: 30 * minute, sinceIfNew: at(now),
  freshness: { receivedAt: at(receipt), validUntil: at(receipt + 15) }, canOpen,
});

const active = {
  ...subject, openedAt: iso(30), episodeId: "11111111-1111-4111-9111-111111111111",
} satisfies Episode;

test("a mismatch does not open before 30 minutes or use a replay to cross the threshold", () => {
  expect(evaluateEpisodes([], [waiting(0, 40)], [mismatch(29, 29)], at(29)).transitions).toEqual([]);
  expect(evaluateEpisodes([], [waiting(0, 40)], [mismatch(30, 29, false)], at(30)).transitions).toEqual([]);
  expect(evaluateEpisodes([], [waiting(0, 40)], [mismatch(30, 30)], at(30)).transitions).toMatchObject([
    { type: "open", episode: { ...subject, openedAt: iso(30) } },
  ]);
});

test("a new mismatch cannot bridge a gap in fresh reports even if no refresh saw the gap", () => {
  expect(evaluateEpisodes([], [waiting(0, 29)], [mismatch(30, 30)], at(30))).toEqual({
    transitions: [], pending: [waiting(30, 45)],
  });
});

test("unknown evidence does not recover a confirmed mismatch and another mismatch does not duplicate it", () => {
  expect(evaluateEpisodes([active], [], [{ ...subject, kind: "uncertain" }], at(45)).transitions).toEqual([]);
  expect(evaluateEpisodes([active], [], [mismatch(50, 50)], at(50)).transitions).toEqual([]);
  const clear = { ...subject, kind: "clear", resolution: "matched" } as const;
  expect(evaluateEpisodes([active], [], [clear], at(55)).transitions).toEqual([
    { episode: active, type: "recovery", resolution: "matched" },
  ]);
  expect(evaluateEpisodes([active], [], [], at(55)).transitions).toEqual([
    { episode: active, type: "recovery", resolution: "scope_removed" },
  ]);
});
