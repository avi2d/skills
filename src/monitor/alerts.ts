import { Effect } from "effect";
import { eventsAfter } from "./alert-store";
import { databaseIn } from "./fleet-store";
import { stateDir } from "./monitor-config";
import { openReadOnly } from "./state-db";

export const alertsCommand = Effect.fnUntraced(function* (after: string) {
  const db = yield* openReadOnly(databaseIn(yield* stateDir));
  const events = yield* eventsAfter(db, after);
  for (const event of events) console.log(JSON.stringify(event));
}, Effect.scoped);
