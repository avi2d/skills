import type { Database } from "bun:sqlite";
import { Effect, Option, Schema } from "effect";
import { MalformedRecord } from "../platform/failures";
import { attempt, unlessAbsent } from "../platform/files";
import { createJournal, journalSnapshot } from "./alert-store";
import type { Signal } from "./episode-policy";
import { updateEpisodes } from "./episode-state";
import { fromStored, QUARTER_HOUR_MS } from "./fleet-data";
import { databaseIn, readCycle } from "./fleet-store";
import { Heartbeat } from "./heartbeat-data";
import { healthConfig, stateDir, type Route } from "./monitor-config";
import { textAt } from "./read-files";
import { Instant, Label } from "./report-data";
import { remoteRead } from "./report-route";
import { begin, openReadOnly, privateState, sqlite } from "./state-db";

const limit = 4096;
const iso = (time: number) => new Date(time).toISOString();
const parseHeartbeat = Schema.decodeUnknownEffect(Schema.fromJsonString(Heartbeat));

const Peer = Schema.Struct({
  collectorId: Label, producerId: Label, firstCheckedAt: Instant,
  last: Schema.NullOr(Schema.Struct({ committedAt: Instant, observedAt: Instant })),
});
type Peer = typeof Peer.Type;
const parsePeer = fromStored(Peer);

const fetchHeartbeat = Effect.fnUntraced(function* (route: typeof Route.Type) {
  const body = yield* route.kind === "ssh" ? remoteRead(route.host, "skills heartbeat --json", limit)
    : textAt(route.path, limit).pipe(Effect.option, Effect.timeoutOption("5 seconds"), Effect.map(Option.flatten));
  return Option.isNone(body) ? null : Option.getOrNull(yield* parseHeartbeat(body.value).pipe(Effect.option));
});

const peerState = Effect.fnUntraced(function* (db: Database | null, enrollment: Pick<Peer, "collectorId" | "producerId">, now: number) {
  const initial: Peer = { ...enrollment, firstCheckedAt: iso(now), last: null };
  if (db === null) return initial;
  const hasPeer = yield* sqlite(() => db.query(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'health_peer'",
  ).get() !== null);
  if (!hasPeer) return initial;
  const row = yield* sqlite(() => db.query<{ body: string }, []>("SELECT body FROM health_peer WHERE id = 1").get());
  if (row === null) return yield* new MalformedRecord({ message: "Skills health state is missing its peer." });
  const peer = yield* parsePeer(row.body);
  if (peer.collectorId !== enrollment.collectorId || peer.producerId !== enrollment.producerId) {
    return yield* new MalformedRecord({ message: "Use a separate Skills health state directory for each collector and peer." });
  }
  return peer;
});

const savePeer = (db: Database, peer: Peer) => sqlite(() => {
  db.run("CREATE TABLE IF NOT EXISTS health_peer (id INTEGER PRIMARY KEY CHECK(id = 1), body TEXT NOT NULL)");
  db.query("INSERT INTO health_peer VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body").run(JSON.stringify(peer));
  db.run("COMMIT");
});

const evaluateHeartbeat = (peer: Peer, heartbeat: typeof Heartbeat.Type | null, now: number) => {
  const observed = heartbeat !== null && heartbeat.collectorId === peer.collectorId &&
    Date.parse(heartbeat.committedAt) <= now + 60_000 && (peer.last === null || heartbeat.committedAt >= peer.last.committedAt);
  const advanced = observed && (peer.last === null || heartbeat.committedAt > peer.last.committedAt);
  const last = advanced ? { committedAt: heartbeat.committedAt, observedAt: iso(now) } : peer.last;
  const evidence = last === null ? Date.parse(peer.firstCheckedAt) : Math.min(Date.parse(last.committedAt), Date.parse(last.observedAt));
  const deadline = evidence + QUARTER_HOUR_MS;
  return { last, advanced, observed, evidence, deadline };
};

const recordHealth = Effect.fnUntraced(function* (
  db: Database, peer: Peer, result: ReturnType<typeof evaluateHeartbeat>, now: number,
) {
  const subject = { scopeId: peer.collectorId, cause: "collector_unavailable" } as const;
  const signal: Signal = now >= result.deadline
    ? { ...subject, kind: "bad", delayMs: QUARTER_HOUR_MS, sinceIfNew: result.evidence, canOpen: true, freshness: null }
    : result.advanced ? { ...subject, kind: "clear", resolution: "heartbeat_advanced" }
    : { ...subject, kind: "uncertain" };
  yield* createJournal(db, { id: peer.producerId, role: "peer" });
  yield* updateEpisodes(db, [signal], now);
});

const assess = Effect.fnUntraced(function* (db: Database | null, record: boolean) {
  const { route, ...enrollment } = yield* healthConfig;
  const heartbeat = yield* fetchHeartbeat(route);
  const now = Date.now();
  const peer = yield* peerState(db, enrollment, now);
  const result = evaluateHeartbeat(peer, heartbeat, now);
  const status = now >= result.deadline ? "silent" : result.observed ? "current" : "unknown";
  if (record && db !== null) yield* recordHealth(db, peer, result, now);
  const journal = db === null ? null : yield* journalSnapshot(db);
  if (journal !== null && (journal.producer.role !== "peer" || journal.producer.id !== peer.producerId)) {
    return yield* new MalformedRecord({ message: "Use a separate Skills state directory for each alert producer." });
  }
  if (record && db !== null) yield* savePeer(db, { ...peer, last: result.last });
  console.log(JSON.stringify({
    version: "skills.health.v1", ...enrollment, asOf: iso(now), status, last: result.last, validUntil: iso(result.deadline),
    activeEpisodes: journal?.activeEpisodes ?? [], eventCursor: journal?.eventCursor ?? "0",
  }));
});

export const healthCommand = Effect.fnUntraced(function* (record: boolean) {
  if (record) {
    const db = yield* begin(databaseIn(yield* privateState));
    if (db === null) return yield* new MalformedRecord({ message: "Another Skills command owns the health state." });
    return yield* assess(db, true);
  }
  const file = databaseIn(yield* stateDir);
  const exists = yield* unlessAbsent(attempt(file, (fs) => fs.stat(file)));
  const db = Option.isNone(exists) ? null : yield* openReadOnly(file);
  return yield* assess(db, false);
}, Effect.scoped);

export const heartbeatCommand = Effect.gen(function* () {
  const { cycle, journal } = yield* readCycle(yield* stateDir);
  const heartbeat = {
    version: "skills.heartbeat.v1", collectorId: journal?.producer.id ?? "collector", committedAt: cycle.committedAt,
  } satisfies typeof Heartbeat.Type;
  console.log(JSON.stringify(heartbeat));
}).pipe(Effect.scoped);
