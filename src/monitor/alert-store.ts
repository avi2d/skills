import type { Database } from "bun:sqlite";
import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Episode, Producer, alertKey, cursor, parseCursor, type Transition } from "./alert-data";
import { fromStored } from "./fleet-data";
import { Instant } from "./report-data";
import { sqlite } from "./state-db";

const readProducer = fromStored(Producer);
const readEpisode = fromStored(Episode);
const Event = Schema.Struct({
  episode: Episode, at: Instant,
  change: Schema.Union([
    Schema.Struct({ type: Schema.Literal("open"), resolution: Schema.Null }),
    Schema.Struct({
      type: Schema.Literal("recovery"),
      resolution: Schema.Literals(["matched", "cause_cleared", "report_accepted", "target_resolved", "heartbeat_advanced", "scope_removed"]),
    }),
  ]),
});
const readEvent = fromStored(Event);
const pageSize = 100;
const retention = 10_000;

const exists = (db: Database) => sqlite(() => db.query(
  "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'alert_producer'",
).get() !== null);

const producerOf = Effect.fnUntraced(function* (db: Database) {
  const row = yield* sqlite(() => db.query<{ body: string }, []>("SELECT body FROM alert_producer WHERE id = 1").get());
  if (row === null) return yield* new MalformedRecord({ message: "Skills alert state is missing its producer." });
  return yield* readProducer(row.body);
});

export const createJournal = Effect.fnUntraced(function* (db: Database, producer: Producer) {
  yield* sqlite(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS alert_producer (id INTEGER PRIMARY KEY CHECK(id = 1), body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS alert_active (key TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS alert_events (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL);
    `);
    db.query("INSERT OR IGNORE INTO alert_producer VALUES (1, ?)").run(JSON.stringify(producer));
  });
  const stored = yield* producerOf(db);
  if (stored.id !== producer.id || stored.role !== producer.role) {
    return yield* new MalformedRecord({ message: "Use a separate Skills state directory for each alert producer." });
  }
});

export const activeEpisodes = Effect.fnUntraced(function* (db: Database) {
  const rows = yield* sqlite(() => db.query<{ body: string }, []>("SELECT body FROM alert_active ORDER BY key").all());
  return yield* Effect.forEach(rows, ({ body }) => readEpisode(body));
});

export const appendTransitions = (db: Database, transitions: readonly Transition[], at: string): Effect.Effect<void, MalformedRecord> =>
  sqlite(() => {
    for (const transition of transitions) {
      const { episode, type } = transition;
      const key = alertKey(episode);
      if (type === "open") {
        db.query("INSERT INTO alert_active VALUES (?, ?)").run(key, JSON.stringify(episode));
      } else {
        db.query("DELETE FROM alert_active WHERE key = ?").run(key);
      }
      const event = { episode, at, change: { type, resolution: type === "open" ? null : transition.resolution } };
      db.query("INSERT INTO alert_events(body) VALUES (?)").run(JSON.stringify(event));
    }
    if (transitions.length > 0) {
      db.query("DELETE FROM alert_events WHERE id <= (SELECT MAX(id) FROM alert_events) - ?").run(retention);
    }
  });

const range = (db: Database) => sqlite(() => db.query<{ first: number | null; last: number | null }, []>(
  "SELECT MIN(id) AS first, MAX(id) AS last FROM alert_events",
).get());

export const journalSnapshot = Effect.fnUntraced(function* (db: Database) {
  if (!(yield* exists(db))) return null;
  const producer = yield* producerOf(db);
  const active = yield* activeEpisodes(db);
  return { producer, activeEpisodes: active, eventCursor: cursor(producer.id, (yield* range(db))?.last ?? 0) };
});

export const eventsAfter = Effect.fnUntraced(function* (db: Database, after: string) {
  const producer = yield* producerOf(db);
  const position = after === "0" ? { producer: producer.id, sequence: 0 } : parseCursor(after);
  if (position === null || position.producer !== producer.id) {
    return yield* new MalformedRecord({ message: "The Skills alert cursor does not belong to this producer." });
  }
  const retained = yield* range(db);
  const first = retained?.first ?? 1;
  if (position.sequence < first - 1) {
    return yield* new MalformedRecord({ message: `Skills alert cursor expired. Earliest retained cursor: ${cursor(producer.id, first)}.` });
  }
  if (position.sequence > (retained?.last ?? 0)) {
    return yield* new MalformedRecord({ message: "The Skills alert cursor is ahead of this producer." });
  }
  const rows = yield* sqlite(() => db.query<{ id: number; body: string }, [number, number]>(
    "SELECT id, body FROM alert_events WHERE id > ? ORDER BY id LIMIT ?",
  ).all(position.sequence, pageSize));
  return yield* Effect.forEach(rows, ({ id, body }) => readEvent(body).pipe(Effect.map(({ episode, at, change }) => ({
    version: "skills.alert.v1", producerId: producer.id, cursor: cursor(producer.id, id),
    eventId: `${episode.episodeId}:${change.type}`, episodeId: episode.episodeId,
    scopeId: episode.scopeId, cause: episode.cause, at, ...change,
  }))));
});
