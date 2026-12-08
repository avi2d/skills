import type { Changes, Database } from "bun:sqlite";
import { Effect, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { Cycle, Observation, Target, fromStored } from "./fleet-data";
import type { Report } from "./report-data";
import { journalSnapshot } from "./alert-store";
import { openReadOnly, sqlite } from "./state-db";

const cycleFrom = fromStored(Cycle);
const observationFrom = fromStored(Observation);
const targetFrom = fromStored(Target);
const observationTo = Schema.encodeEffect(Schema.fromJsonString(Observation), { onExcessProperty: "error" });
const cycleTo = Schema.encodeEffect(Schema.fromJsonString(Cycle), { onExcessProperty: "error" });
const encodeError = () => new MalformedRecord({ message: "Skills SQLite state has an invalid record." });
export const databaseIn = (state: string): string => `${state}/fleet.sqlite`;

export const createTables = (db: Database): Effect.Effect<Changes, MalformedRecord> => sqlite(() => db.run(`
  CREATE TABLE IF NOT EXISTS cycle (id INTEGER PRIMARY KEY CHECK(id = 1), body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS targets (source TEXT PRIMARY KEY, body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS observations (scope TEXT PRIMARY KEY, since TEXT NOT NULL, body TEXT);
  CREATE TABLE IF NOT EXISTS report_events (
    id INTEGER PRIMARY KEY, scope TEXT NOT NULL, epoch TEXT NOT NULL, sequence INTEGER NOT NULL,
    received_at TEXT NOT NULL, UNIQUE(scope, epoch, sequence)
  );
`));

export const readCycle = Effect.fnUntraced(function* (state: string) {
  const db = yield* openReadOnly(databaseIn(state));
  const row = yield* sqlite(() => db.query<{ body: string }, []>("SELECT body FROM cycle WHERE id = 1").get());
  if (row === null) return yield* new MalformedRecord({ message: "No Skills collection has committed. Run skills refresh." });
  const cycle = yield* cycleFrom(row.body);
  return { cycle, journal: yield* journalSnapshot(db) };
});

export const readTarget = Effect.fnUntraced(function* (db: Database, source: string) {
  const row = yield* sqlite(() => db.query<{ body: string }, [string]>("SELECT body FROM targets WHERE source = ?").get(source));
  return row === null ? null : yield* targetFrom(row.body);
});

export const saveTarget = (db: Database, source: string, target: typeof Target.Type): Effect.Effect<Changes, MalformedRecord> => sqlite(() => db.query(
  "INSERT INTO targets VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET body = excluded.body",
).run(source, JSON.stringify(target)));

export const readObservation = Effect.fnUntraced(function* (db: Database, scope: string, at: string) {
  const row = yield* sqlite(() => db.query<{ since: string; body: string | null }, [string]>(
    "SELECT since, body FROM observations WHERE scope = ?",
  ).get(scope));
  if (row === null) {
    yield* sqlite(() => db.query("INSERT INTO observations(scope, since) VALUES (?, ?)").run(scope, at));
    return { since: at, last: null };
  }
  return { since: row.since, last: row.body === null ? null : yield* observationFrom(row.body) };
});

export const seenEpoch = (db: Database, scope: string, report: Report): Effect.Effect<boolean, MalformedRecord> => sqlite(() => db.query<{ found: number }, [string, string]>(
  "SELECT 1 AS found FROM report_events WHERE scope = ? AND epoch = ? LIMIT 1",
).get(scope, report.epoch) !== null);

export const saveObservation = Effect.fnUntraced(function* (db: Database, scope: string, observation: Observation) {
  const body = yield* observationTo(observation).pipe(Effect.mapError(encodeError));
  yield* sqlite(() => {
    const { epoch, sequence } = observation.report;
    db.query("INSERT INTO report_events(scope, epoch, sequence, received_at) VALUES (?, ?, ?, ?)").run(
      scope, epoch, sequence, observation.receivedAt,
    );
    db.query("UPDATE observations SET body = ? WHERE scope = ?").run(body, scope);
  });
});

export const commitCycle = Effect.fnUntraced(function* (db: Database, cycle: typeof Cycle.Type) {
  const body = yield* cycleTo(cycle).pipe(Effect.mapError(encodeError));
  yield* sqlite(() => {
    db.query("INSERT INTO cycle VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body").run(body);
    db.run("COMMIT");
  });
});
