import { Effect, Option } from "effect";
import { MalformedRecord } from "../platform/failures";
import { unlessAbsent } from "../platform/files";
import { accountConfig, stateDir } from "./monitor-config";
import { realPath, textAt } from "./read-files";
import { formatReport, parseReport, REPORT_LIMIT, scopeKey, type Blocker, type Report } from "./report-data";
import { readSessions } from "./session-spool";
import { begin, privateState } from "./state-db";
import { replaceRecord } from "./replace-record";
import { fetchReference } from "./trusted-reference";
import { verify } from "./verify";

const exportFile = (dir: string) => `${dir}/account-report.json`;

const replaceExport = Effect.fnUntraced(function* (file: string, report: Report) {
  const body = yield* formatReport(report);
  if (new TextEncoder().encode(body).length > REPORT_LIMIT) {
    return yield* new MalformedRecord({ message: "The Skills report exceeds its size limit." });
  }
  yield* replaceRecord(file, body);
});

const report = Effect.fnUntraced(function* (refusal: typeof Blocker.Type | undefined) {
  const config = yield* accountConfig;
  const dir = yield* privateState;
  const lock = yield* begin(`${dir}/report-writer.sqlite`);
  if (lock === null) return;
  const file = exportFile(dir);
  const existing = yield* unlessAbsent(textAt(file, REPORT_LIMIT));
  const previous = Option.isSome(existing) ? yield* parseReport(existing.value) : null;
  const reference = yield* fetchReference(config.reference, config.scope, config.checkout);
  const sessions = yield* readSessions(dir, scopeKey(config.scope), reference?.settled ?? []);
  const facts = yield* verify(config.checkout, reference?.revision ?? null, reference?.manifest ?? undefined);
  const sameScope = previous !== null && scopeKey(previous.scope) === scopeKey(config.scope);
  if (sameScope && Date.parse(facts.checkedAt) <= Date.parse(previous.facts.checkedAt)) {
    return yield* new MalformedRecord({ message: "The report clock did not advance." });
  }
  if (refusal !== undefined && facts.checkout.dirty !== true) {
    return yield* new MalformedRecord({ message: "A dirty update refusal needs a verified dirty checkout." });
  }
  const blocker = refusal ?? (sameScope && facts.checkout.dirty !== false ? previous.blocker : undefined);
  yield* replaceExport(file, {
    version: "skills.report.v2",
    scope: config.scope,
    epoch: sameScope ? previous.epoch : crypto.randomUUID().replaceAll("-", ""),
    sequence: sameScope ? previous.sequence + 1 : 1,
    facts,
    sessions: sessions ?? [],
    ...(blocker === undefined ? {} : { blocker }),
  });
});

export const reportCommand = Effect.fnUntraced(function* (refusal?: typeof Blocker.Type) {
  yield* Effect.scoped(report(refusal));
});

export const exportCommand = Effect.gen(function* () {
  const dir = yield* stateDir;
  const file = yield* realPath(exportFile(dir));
  if (Option.isNone(file)) return yield* new MalformedRecord({ message: "No Skills report exists. Run skills report." });
  const data = yield* parseReport(yield* textAt(file.value, REPORT_LIMIT));
  console.log(yield* formatReport(data));
});
