import { Schema } from "effect";
import { Instant, Label } from "./report-data";

export const Heartbeat = Schema.Struct({
  version: Schema.Literal("skills.heartbeat.v1"), collectorId: Label, committedAt: Instant,
});
