import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { activeEpisodes, appendTransitions } from "./alert-store";
import { evaluateEpisodes, Pending, type Signal } from "./episode-policy";
import { fromStored } from "./fleet-data";
import { sqlite } from "./state-db";

const readPending = fromStored(Pending);

export const updateEpisodes = Effect.fnUntraced(function* (db: Database, signals: readonly Signal[], now: number, keepMissing?: Parameters<typeof evaluateEpisodes>[4]) {
  const active = yield* activeEpisodes(db);
  const pending = yield* sqlite(() => {
    db.run("CREATE TABLE IF NOT EXISTS alert_pending (body TEXT NOT NULL)");
    return db.query<{ body: string }, []>("SELECT body FROM alert_pending").all();
  });
  const evaluated = evaluateEpisodes(active, yield* Effect.forEach(pending, ({ body }) => readPending(body)), signals, now, keepMissing);
  yield* appendTransitions(db, evaluated.transitions, new Date(now).toISOString());
  yield* sqlite(() => {
    db.run("DELETE FROM alert_pending");
    const insert = db.query("INSERT INTO alert_pending VALUES (?)");
    for (const item of evaluated.pending) insert.run(JSON.stringify(item));
  });
});
